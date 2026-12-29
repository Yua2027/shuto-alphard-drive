"""
Blender 4.0 Procedural Modeling Script: Photorealistic 40-Series Toyota Alphard Executive Lounge
Upgraded Exterior & Luxury RHD Cockpit Edition:
  - 20-station sculpted MPV body shell with Z-character crease, fender flares, & crisp wheel arches
  - Iconic 44-block faceted front grille, 3-eye Bi-Beam LED headlamps, & winged 3-tier OLED tail lamps
  - Authentic minivan dual A-pillar + triangular front quarter window (三角窓)
  - Smoothly rounded, door-mounted aerodynamic side mirrors (with dedicated Mirror_Glass_L/R)
  - Multi-tier sculpted matte-leather RHD dashboard, curved meter hood, & stepped center console
  - Two-tone Steering Wheel (glossy dark woodgrain top arc + matte black leather grips + glowing white buttons)
  - Windshield black ceramic frit frame, Safety Sense ADAS trapezoidal cover, compact dashcam, & peeking wipers

Coordinate convention:
  Blender: +Y = Front, -Y = Rear, +X = Right (RHD Driver Side), +Z = Up
  glTF (export_yup=True): -Z = Front, +Z = Rear, +X = Right, +Y = Up
"""

import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUTPUT_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "alphard.glb")
)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(
    name,
    base_color=(0.8, 0.8, 0.8, 1.0),
    metallic=0.0,
    roughness=0.5,
    coat_weight=0.0,
    coat_roughness=0.06,
    emission=None,
    emission_strength=0.0,
    alpha=1.0,
    ior=1.45,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = ior
    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


def set_smooth(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.data.update()


def link_obj(obj, parent=None):
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def create_empty(name, location=(0, 0, 0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.location = location
    return link_obj(empty, parent)


def create_box(name, size, location, mat, parent=None, bevel=0.0, segments=2, rot=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def create_beam(name, p0, p1, w_x, w_y, mat, parent=None, bevel=0.012):
    """Creates a clean beveled structural pillar/beam strictly connecting 3D points p0 -> p1."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    diff = v1 - v0
    length = diff.length
    mid = (v0 + v1) * 0.5
    quat = diff.normalized().to_track_quat("Z", "Y")

    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w_x, w_y, length), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=min(bevel, w_x * 0.35, w_y * 0.35),
            segments=2,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = mid
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = quat
    obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def create_quad_panel(name, pts, mat, parent=None, thickness=0.014):
    """Creates a thin double-sided solid glass/trim panel from 4 ordered 3D corner points."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in pts]
    face = bm.faces.new(verts)
    bmesh.ops.recalc_face_normals(bm, faces=[face])
    if thickness > 0:
        ret = bmesh.ops.extrude_face_region(bm, geom=[face])
        ext_verts = [e for e in ret["geom"] if isinstance(e, bmesh.types.BMVert)]
        nrm = face.normal.copy()
        bmesh.ops.translate(bm, verts=ext_verts, vec=-nrm * thickness)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def create_lofted_body(name, stations, mat, parent=None, subdiv=2):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    rings = []
    for y, pts in stations:
        full_pts = [(x, y, z) for x, z in pts]
        for x, z in reversed(pts[1:-1]):
            full_pts.append((-x, y, z))
        rings.append([bm.verts.new(p) for p in full_pts])

    n_ring = len(rings[0])
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_ring):
            jn = (j + 1) % n_ring
            try:
                bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            except ValueError:
                pass
    try:
        bm.faces.new(list(reversed(rings[0])))
    except ValueError:
        pass
    try:
        bm.faces.new(rings[-1])
    except ValueError:
        pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    if subdiv > 0:
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = subdiv
        mod.render_levels = subdiv
    link_obj(obj, parent)
    bpy.context.view_layer.objects.active = obj
    if subdiv > 0:
        bpy.ops.object.modifier_apply(modifier="Subsurf")
    set_smooth(obj)
    return obj


def build_rounded_mirror(side_sign, mats, parent):
    """Builds a sculpted, smoothly rounded aerodynamic 40-series door mirror."""
    side = "R" if side_sign > 0 else "L"
    m_root = create_empty(f"SideMirror_{side}", (side_sign * 0.90, 0.96, 1.15), parent=parent)

    # Door-mounted sleek aerodynamic stalk
    create_beam(
        f"Mirror_Stalk_{side}",
        (0.0, 0.02, -0.04),
        (side_sign * 0.10, -0.02, 0.06),
        0.048,
        0.095,
        mats["paint_black_trim"],
        parent=m_root,
        bevel=0.012,
    )

    # Smoothly rounded teardrop mirror housing (subdivided sculpted ellipsoid/shell)
    mesh = bpy.data.meshes.new(f"Mirror_Housing_{side}")
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    for v in bm.verts:
        # Elongate along X, flatten slightly on rear (-Y) face for mirror opening, taper outer tip
        vx, vy, vz = v.co.x, v.co.y, v.co.z
        taper = 1.0 - max(0.0, vx * side_sign) * 0.25
        v.co.x = vx * 0.115
        v.co.y = (vy * 0.075 if vy > 0 else vy * 0.038) * taper
        v.co.z = vz * 0.078 * taper
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    shell = bpy.data.objects.new(f"Mirror_Housing_{side}", mesh)
    shell.location = (side_sign * 0.145, -0.015, 0.075)
    shell.rotation_euler = (0.0, 0.0, -side_sign * 0.14)
    shell.data.materials.append(mats["paint"])
    set_smooth(shell)
    link_obj(shell, m_root)

    # Lower gloss-black aerodynamic cap
    create_box(
        f"Mirror_LowerCap_{side}",
        (0.18, 0.085, 0.032),
        (side_sign * 0.14, -0.012, 0.018),
        mats["paint_black_trim"],
        parent=m_root,
        bevel=0.014,
        rot=(0.0, 0.0, -side_sign * 0.14),
    )
    # Turn signal blade on forward outer edge
    create_box(
        f"Mirror_Turn_{side}",
        (0.14, 0.016, 0.014),
        (side_sign * 0.155, 0.056, 0.068),
        mats["turn_led_r"] if side_sign > 0 else mats["turn_led_l"],
        parent=m_root,
        bevel=0.004,
        rot=(0.0, 0.0, -side_sign * 0.14),
    )

    # Reflective Mirror Glass Plane (Clean UVs for lightweight procedural nighttime bokeh shader!)
    g_mesh = bpy.data.meshes.new(f"Mirror_Glass_{side}")
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    gw, gh = 0.095, 0.058
    pts = [
        (-gw, 0.0, -gh),
        (gw, 0.0, -gh),
        (gw, 0.0, gh),
        (-gw, 0.0, gh),
    ]
    uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    verts = [bm.verts.new(p) for p in pts]
    f = bm.faces.new(verts)
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
    bm.to_mesh(g_mesh)
    bm.free()
    glass = bpy.data.objects.new(f"Mirror_Glass_{side}", g_mesh)
    glass.location = (side_sign * 0.145, -0.056, 0.075)
    # Angled slightly inward toward RHD driver eye
    glass.rotation_euler = (0.0, 0.0, -side_sign * 0.22)
    glass.data.materials.append(mats["mirror_glass"])
    link_obj(glass, m_root)


def build_two_tone_steering_wheel(mats, parent):
    """
    40-Series Executive Lounge Two-Tone Steering Wheel:
      - Upper ~110 deg arc: Glossy dark Uzukuri woodgrain (艶のあるダーク木目調)
      - Grip / lower ~250 deg: Matte black stitched leather with thumb contours
      - Sculpted leather airbag hub + 3 satin-silver spokes + softly glowing white buttons!
    """
    steer_pivot = create_empty("Steering_Wheel", (0.43, 0.56, 1.055), parent=parent)
    steer_pivot.rotation_euler = (0.32, 0.0, 0.0)

    rim_rad = 0.180
    tube_rad = 0.020
    seg_major = 48
    seg_minor = 14

    def build_arc(name, ang_start, ang_end, mat, bolster=False):
        mesh = bpy.data.meshes.new(name)
        bm = bmesh.new()
        steps = max(8, int(seg_major * (ang_end - ang_start) / (2.0 * math.pi)))
        rings = []
        for i in range(steps + 1):
            a = ang_start + (ang_end - ang_start) * (i / steps)
            ca, sa = math.cos(a), math.sin(a)
            # Subtle sporty 10-and-2 thumb bolsters on leather grip section
            rad_boost = 1.0
            if bolster:
                d_left = abs(a - 2.52)
                d_right = abs(a - 0.62)
                rad_boost += 0.14 * math.exp(-((min(d_left, d_right)) / 0.16) ** 2)
            ring = []
            for j in range(seg_minor):
                b = 2.0 * math.pi * j / seg_minor
                tr = tube_rad * rad_boost
                r = rim_rad + tr * math.cos(b)
                ring.append(bm.verts.new((r * ca, tr * math.sin(b) * 0.92, r * sa)))
            rings.append(ring)
        for i in range(steps):
            r0 = rings[i]
            r1 = rings[i + 1]
            for j in range(seg_minor):
                jn = (j + 1) % seg_minor
                bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(name, mesh)
        obj.data.materials.append(mat)
        set_smooth(obj)
        return link_obj(obj, steer_pivot)

    # Top ~108 deg glossy dark woodgrain arc (centered at pi/2 = top!)
    wood_half = math.radians(54)
    build_arc("Steering_Rim_Wood", math.pi * 0.5 - wood_half, math.pi * 0.5 + wood_half, mats["steering_wood"], False)
    # Remaining ~252 deg matte stitched black leather arc
    build_arc("Steering_Rim_Leather", math.pi * 0.5 + wood_half, math.pi * 2.5 - wood_half, mats["leather_matte"], True)

    # Sculpted leather airbag boss & Toyota emblem
    create_box("Steering_Hub", (0.142, 0.062, 0.118), (0.0, 0.010, -0.005), mats["leather_matte"], parent=steer_pivot, bevel=0.026)
    create_box("Steering_Hub_Ring", (0.056, 0.012, 0.038), (0.0, -0.023, 0.002), mats["chrome"], parent=steer_pivot, bevel=0.006)

    # 3 sculpted satin-silver/dark-chrome spokes
    create_box("Steering_SpokeL", (0.125, 0.026, 0.044), (-0.112, 0.006, -0.008), mats["satin_silver"], parent=steer_pivot, bevel=0.008)
    create_box("Steering_SpokeR", (0.125, 0.026, 0.044), (0.112, 0.006, -0.008), mats["satin_silver"], parent=steer_pivot, bevel=0.008)
    create_box("Steering_SpokeB", (0.048, 0.026, 0.125), (0.0, 0.006, -0.112), mats["satin_silver"], parent=steer_pivot, bevel=0.008)

    # Softly glowing white illuminated steering wheel switches (Audio / ACC / Lane Trace Assist!)
    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        create_box(f"Switch_Pod_{side}", (0.056, 0.020, 0.038), (s * 0.105, -0.004, -0.006), mats["paint_black_trim"], parent=steer_pivot, bevel=0.005)
        for bx, bz in ((-0.014, 0.008), (0.014, 0.008), (-0.014, -0.008), (0.014, -0.008)):
            create_box(
                f"Switch_Glow_{side}_{bx:.2f}_{bz:.2f}",
                (0.011, 0.005, 0.007),
                (s * 0.105 + bx, -0.015, -0.006 + bz),
                mats["button_glow"],
                parent=steer_pivot,
                bevel=0.001,
            )

    return steer_pivot


def build_wheel(name, is_right, mats, parent):
    """Detailed 19-inch Alphard Executive Lounge multi-spoke machined wheel + ventilated rotor."""
    wheel_root = create_empty(name, (0, 0, 0), parent)
    tire_r = 0.365
    rim_r = 0.254
    tire_w = 0.235
    sign = 1.0 if is_right else -1.0

    # Tire profile
    mesh = bpy.data.meshes.new(f"{name}_Tire")
    bm = bmesh.new()
    hw = tire_w * 0.5
    profile = [
        (-hw * 0.88, rim_r * 0.96),
        (-hw * 0.96, rim_r + 0.025),
        (-hw * 1.02, rim_r + 0.065),
        (-hw * 0.98, tire_r - 0.018),
        (-hw * 0.85, tire_r),
        (-hw * 0.42, tire_r + 0.002),
        (-hw * 0.38, tire_r - 0.005),
        (-hw * 0.33, tire_r + 0.002),
        (-hw * 0.04, tire_r + 0.002),
        (0.0, tire_r - 0.006),
        (hw * 0.04, tire_r + 0.002),
        (hw * 0.33, tire_r + 0.002),
        (hw * 0.38, tire_r - 0.005),
        (hw * 0.42, tire_r + 0.002),
        (hw * 0.85, tire_r),
        (hw * 0.98, tire_r - 0.018),
        (hw * 1.02, rim_r + 0.065),
        (hw * 0.96, rim_r + 0.025),
        (hw * 0.88, rim_r * 0.96),
    ]
    segs = 38
    rings = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new((px, pr * ca, pr * sa)) for px, pr in profile])
    for i in range(segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs]
        for j in range(len(profile)):
            jn = (j + 1) % len(profile)
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    tire_obj = bpy.data.objects.new(f"{name}_Tire", mesh)
    tire_obj.data.materials.append(mats["tire"])
    set_smooth(tire_obj)
    link_obj(tire_obj, wheel_root)

    # Rim barrel
    barrel_mesh = bpy.data.meshes.new(f"{name}_Barrel")
    bm = bmesh.new()
    bprof = [
        (-hw * 0.86, rim_r * 0.97),
        (-hw * 0.86, rim_r * 0.88),
        (hw * 0.82, rim_r * 0.88),
        (hw * 0.90, rim_r * 0.97),
        (hw * 0.92, rim_r * 1.005),
        (hw * 0.86, rim_r * 1.005),
    ]
    rings = []
    for i in range(32):
        ang = 2.0 * math.pi * i / 32
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new((px * sign, pr * ca, pr * sa)) for px, pr in bprof])
    for i in range(32):
        r0 = rings[i]
        r1 = rings[(i + 1) % 32]
        for j in range(len(bprof)):
            jn = (j + 1) % len(bprof)
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(barrel_mesh)
    bm.free()
    barrel_obj = bpy.data.objects.new(f"{name}_Barrel", barrel_mesh)
    barrel_obj.data.materials.append(mats["rim_dark"])
    set_smooth(barrel_obj)
    link_obj(barrel_obj, wheel_root)

    # 10 twin machined spokes + center cap
    spokes_mesh = bpy.data.meshes.new(f"{name}_Spokes")
    bm = bmesh.new()
    outer_x = sign * (hw * 0.84)
    inner_x = sign * (hw * 0.56)
    for s in range(10):
        base_ang = 2.0 * math.pi * s / 10
        for sub, twist in ((-1, -0.095), (1, 0.095)):
            a0 = base_ang + sub * 0.06
            a1 = base_ang + twist * 1.45
            p0 = Vector((inner_x, 0.068 * math.cos(a0), 0.068 * math.sin(a0)))
            p1 = Vector((outer_x, rim_r * 0.96 * math.cos(a1), rim_r * 0.96 * math.sin(a1)))
            t0 = Vector((0, -math.sin(a0), math.cos(a0)))
            t1 = Vector((0, -math.sin(a1), math.cos(a1)))
            nx = Vector((-sign * 0.016, 0, 0))
            v = [
                bm.verts.new(p0 - t0 * 0.011),
                bm.verts.new(p0 + t0 * 0.011),
                bm.verts.new(p1 + t1 * 0.015),
                bm.verts.new(p1 - t1 * 0.015),
                bm.verts.new(p0 - t0 * 0.011 + nx),
                bm.verts.new(p0 + t0 * 0.011 + nx),
                bm.verts.new(p1 + t1 * 0.015 + nx),
                bm.verts.new(p1 - t1 * 0.015 + nx),
            ]
            for fi in ((0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
                bm.faces.new([v[k] for k in fi])

    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.076, radius2=0.054, depth=0.045,
        matrix=Matrix.Translation((sign * hw * 0.62, 0, 0)) @ Matrix.Rotation(math.pi * 0.5 * (-sign), 4, "Y"),
    )
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(spokes_mesh)
    bm.free()
    spokes_obj = bpy.data.objects.new(f"{name}_Spokes", spokes_mesh)
    spokes_obj.data.materials.append(mats["rim_machined"])
    set_smooth(spokes_obj)
    link_obj(spokes_obj, wheel_root)

    # Brake disc
    disc_mesh = bpy.data.meshes.new(f"{name}_BrakeDisc")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=28, radius1=0.175, radius2=0.175, depth=0.024,
        matrix=Matrix.Translation((sign * hw * 0.15, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
    )
    bm.to_mesh(disc_mesh)
    bm.free()
    disc_obj = bpy.data.objects.new(f"{name}_BrakeDisc", disc_mesh)
    disc_obj.data.materials.append(mats["brake_disc"])
    set_smooth(disc_obj)
    link_obj(disc_obj, wheel_root)

    return wheel_root


def build_caliper(name, is_right, is_front, mats, parent):
    sign = 1.0 if is_right else -1.0
    create_box(
        name,
        (0.058, 0.115, 0.145),
        (sign * 0.022, -0.14 if is_front else 0.14, 0.03),
        mats["caliper"],
        parent=parent,
        bevel=0.012,
    )


def build_alphard():
    clear_scene()

    mats = {
        "paint": make_pbr_mat(
            "Alphard_PearlWhite",
            base_color=(0.91, 0.915, 0.93, 1.0),
            metallic=0.22,
            roughness=0.13,
            coat_weight=1.0,
            coat_roughness=0.05,
        ),
        "paint_black_trim": make_pbr_mat(
            "GlossBlack_Trim",
            base_color=(0.012, 0.013, 0.016, 1.0),
            metallic=0.12,
            roughness=0.07,
            coat_weight=0.95,
            coat_roughness=0.04,
        ),
        "matte_plastic": make_pbr_mat(
            "MattePlastic_Dark",
            base_color=(0.024, 0.026, 0.030, 1.0),
            metallic=0.0,
            roughness=0.82,
        ),
        "frit_black": make_pbr_mat(
            "Windshield_Frit",
            base_color=(0.008, 0.009, 0.011, 1.0),
            metallic=0.0,
            roughness=0.45,
        ),
        "chrome": make_pbr_mat(
            "Brushed_Chrome",
            base_color=(0.93, 0.95, 0.98, 1.0),
            metallic=1.0,
            roughness=0.05,
        ),
        "satin_silver": make_pbr_mat(
            "Satin_Silver",
            base_color=(0.64, 0.66, 0.70, 1.0),
            metallic=0.88,
            roughness=0.26,
        ),
        "dark_chrome": make_pbr_mat(
            "Dark_SputterChrome",
            base_color=(0.24, 0.26, 0.30, 1.0),
            metallic=0.96,
            roughness=0.12,
        ),
        "glass_windshield": make_pbr_mat(
            "Windshield_Glass",
            base_color=(0.04, 0.06, 0.08, 1.0),
            metallic=0.1,
            roughness=0.02,
            coat_weight=1.0,
            alpha=0.14,
            ior=1.52,
        ),
        "glass_privacy": make_pbr_mat(
            "Privacy_Glass",
            base_color=(0.008, 0.010, 0.014, 1.0),
            metallic=0.28,
            roughness=0.02,
            coat_weight=1.0,
            alpha=0.92,
            ior=1.52,
        ),
        "mirror_glass": make_pbr_mat(
            "Mirror_Glass",
            base_color=(0.06, 0.07, 0.09, 1.0),
            metallic=0.95,
            roughness=0.02,
        ),
        "tire": make_pbr_mat(
            "Tire_Rubber",
            base_color=(0.024, 0.025, 0.027, 1.0),
            metallic=0.0,
            roughness=0.84,
        ),
        "rim_machined": make_pbr_mat(
            "Alloy_Machined",
            base_color=(0.88, 0.90, 0.93, 1.0),
            metallic=0.96,
            roughness=0.11,
        ),
        "rim_dark": make_pbr_mat(
            "Alloy_DarkGunmetal",
            base_color=(0.08, 0.09, 0.11, 1.0),
            metallic=0.82,
            roughness=0.24,
        ),
        "brake_disc": make_pbr_mat(
            "Brake_Steel",
            base_color=(0.56, 0.57, 0.60, 1.0),
            metallic=0.92,
            roughness=0.30,
        ),
        "caliper": make_pbr_mat(
            "Brake_Caliper",
            base_color=(0.35, 0.37, 0.40, 1.0),
            metallic=0.75,
            roughness=0.35,
        ),
        "headlight_led": make_pbr_mat(
            "Headlight_LED",
            base_color=(0.96, 0.98, 1.0, 1.0),
            roughness=0.04,
            emission=(0.94, 0.97, 1.0),
            emission_strength=6.5,
        ),
        "drl_led": make_pbr_mat(
            "DRL_LED",
            base_color=(0.96, 0.98, 1.0, 1.0),
            roughness=0.05,
            emission=(0.92, 0.96, 1.0),
            emission_strength=4.2,
        ),
        "tail_led": make_pbr_mat(
            "Tail_LED",
            base_color=(0.72, 0.015, 0.015, 1.0),
            roughness=0.08,
            emission=(1.0, 0.03, 0.02),
            emission_strength=2.2,
        ),
        "brake_led": make_pbr_mat(
            "Brake_LED",
            base_color=(0.82, 0.015, 0.015, 1.0),
            roughness=0.08,
            emission=(1.0, 0.03, 0.015),
            emission_strength=1.1,
        ),
        "turn_led_l": make_pbr_mat(
            "TurnSignal_L_Mat",
            base_color=(0.32, 0.16, 0.02, 1.0),
            roughness=0.1,
            emission=(1.0, 0.45, 0.02),
            emission_strength=0.08,
        ),
        "turn_led_r": make_pbr_mat(
            "TurnSignal_R_Mat",
            base_color=(0.32, 0.16, 0.02, 1.0),
            roughness=0.1,
            emission=(1.0, 0.45, 0.02),
            emission_strength=0.08,
        ),
        "reverse_led": make_pbr_mat(
            "Reverse_LED",
            base_color=(0.85, 0.88, 0.92, 1.0),
            roughness=0.08,
            emission=(0.95, 0.97, 1.0),
            emission_strength=0.08,
        ),
        "tail_lens_smoked": make_pbr_mat(
            "Tail_SmokedLens",
            base_color=(0.07, 0.008, 0.008, 1.0),
            metallic=0.18,
            roughness=0.03,
            coat_weight=1.0,
            alpha=0.58,
        ),
        "plate_white": make_pbr_mat(
            "LicensePlate_White",
            base_color=(0.90, 0.91, 0.89, 1.0),
            roughness=0.38,
            emission=(0.88, 0.90, 0.86),
            emission_strength=0.10,
        ),
        "plate_green": make_pbr_mat(
            "LicensePlate_Green",
            base_color=(0.03, 0.24, 0.10, 1.0),
            roughness=0.45,
        ),
        # Interior luxury materials (matte synthetic leather + glossy dark Uzukuri woodgrain!)
        "leather_matte": make_pbr_mat(
            "Interior_LeatherMatte",
            base_color=(0.026, 0.025, 0.028, 1.0),
            metallic=0.0,
            roughness=0.84,
        ),
        "headliner": make_pbr_mat(
            "Interior_Headliner",
            base_color=(0.038, 0.038, 0.042, 1.0),
            metallic=0.0,
            roughness=0.94,
        ),
        "leather_camel": make_pbr_mat(
            "Interior_LeatherSunset",
            base_color=(0.16, 0.09, 0.06, 1.0),
            roughness=0.72,
        ),
        "wood_uzukuri": make_pbr_mat(
            "Interior_Woodgrain",
            base_color=(0.09, 0.048, 0.026, 1.0),
            metallic=0.04,
            roughness=0.14,
            coat_weight=0.95,
            coat_roughness=0.05,
        ),
        "steering_wood": make_pbr_mat(
            "Steering_WoodGloss",
            base_color=(0.11, 0.052, 0.024, 1.0),
            metallic=0.05,
            roughness=0.10,
            coat_weight=1.0,
            coat_roughness=0.03,
        ),
        "button_glow": make_pbr_mat(
            "Steering_Buttons_Glow",
            base_color=(0.90, 0.94, 1.0, 1.0),
            roughness=0.2,
            emission=(0.88, 0.93, 1.0),
            emission_strength=0.72,
        ),
        "dashcam_led": make_pbr_mat(
            "Dashcam_StatusLED",
            base_color=(0.1, 0.9, 0.35, 1.0),
            roughness=0.2,
            emission=(0.15, 0.95, 0.35),
            emission_strength=1.4,
        ),
        "screen_navi": make_pbr_mat(
            "Interior_NaviScreen",
            base_color=(0.015, 0.03, 0.055, 1.0),
            roughness=0.08,
            emission=(0.10, 0.24, 0.42),
            emission_strength=0.45,
        ),
        "screen_cluster": make_pbr_mat(
            "Interior_ClusterScreen",
            base_color=(0.01, 0.02, 0.035, 1.0),
            roughness=0.08,
            emission=(0.18, 0.32, 0.50),
            emission_strength=0.50,
        ),
    }

    root = create_empty("Alphard_Root", (0, 0, 0))
    chassis = create_empty("Body_Chassis", (0, 0, 0), parent=root)

    # =========================================================================
    # 1. HIGH-RESOLUTION SCULPTED 40-SERIES ALPHARD BODY SHELL (18 STATIONS!)
    # =========================================================================
    # Includes sculpted lower skirt flare, authentic Z-side crease, muscular wheel arches,
    # and clean sculpted hood power dome + rear tailgate shoulders!
    # Stations inside the cabin (-2.10 to +1.05) drop inward from the door beltline (X=0.84, Z=1.13)
    # down to cabin floor (X=0.72, Z=0.30 -> X=0.0, Z=0.28) creating a TRUE hollow car body-in-white tub!
    lower_stations = [
        (-2.500, [(0.0, 0.23), (0.64, 0.23), (0.81, 0.34), (0.84, 0.62), (0.83, 0.96), (0.76, 1.09), (0.70, 1.09), (0.0, 1.10)]),
        (-2.465, [(0.0, 0.20), (0.74, 0.21), (0.88, 0.35), (0.905, 0.66), (0.885, 1.04), (0.81, 1.13), (0.75, 1.12), (0.0, 1.13)]),
        (-2.30,  [(0.0, 0.185), (0.79, 0.195), (0.915, 0.37), (0.928, 0.70), (0.90, 1.07), (0.835, 1.14), (0.76, 0.42), (0.0, 0.32)]),
        (-1.92,  [(0.0, 0.18), (0.78, 0.19), (0.925, 0.39), (0.942, 0.74), (0.905, 1.08), (0.84, 1.14), (0.76, 0.36), (0.0, 0.28)]),
        # Rear wheel arch carved opening
        (-1.74,  [(0.0, 0.18), (0.66, 0.20), (0.68, 0.56), (0.955, 0.79), (0.915, 1.09), (0.845, 1.14), (0.76, 0.36), (0.0, 0.28)]),
        (-1.50,  [(0.0, 0.18), (0.64, 0.20), (0.66, 0.66), (0.962, 0.82), (0.915, 1.09), (0.845, 1.14), (0.76, 0.36), (0.0, 0.28)]),
        (-1.26,  [(0.0, 0.18), (0.66, 0.20), (0.68, 0.56), (0.952, 0.79), (0.912, 1.08), (0.842, 1.14), (0.76, 0.36), (0.0, 0.28)]),
        (-1.05,  [(0.0, 0.175), (0.79, 0.185), (0.928, 0.38), (0.938, 0.73), (0.90, 1.08), (0.84, 1.135), (0.76, 0.34), (0.0, 0.28)]),
        # Sliding door & front door hollow cabin interior!
        (-0.45,  [(0.0, 0.175), (0.805, 0.185), (0.922, 0.36), (0.938, 0.72), (0.895, 1.07), (0.835, 1.13), (0.76, 0.34), (0.0, 0.28)]),
        (0.25,   [(0.0, 0.175), (0.805, 0.185), (0.925, 0.37), (0.942, 0.74), (0.898, 1.07), (0.835, 1.125), (0.76, 0.34), (0.0, 0.28)]),
        (0.95,   [(0.0, 0.18), (0.79, 0.19), (0.928, 0.39), (0.942, 0.75), (0.892, 1.07), (0.825, 1.12), (0.76, 0.34), (0.0, 0.28)]),
        # Firewall / windshield cowl transition (Y=1.24 rises smoothly up to exterior hood at Y=1.52!)
        (1.24,   [(0.0, 0.18), (0.66, 0.20), (0.68, 0.56), (0.952, 0.79), (0.888, 1.06), (0.80, 1.11), (0.74, 0.52), (0.0, 0.48)]),
        (1.56,   [(0.0, 0.185), (0.64, 0.20), (0.66, 0.66), (0.962, 0.82), (0.885, 1.05), (0.77, 1.11), (0.66, 1.12), (0.0, 1.13)]),
        (1.78,   [(0.0, 0.185), (0.66, 0.20), (0.68, 0.56), (0.945, 0.78), (0.872, 1.03), (0.75, 1.105), (0.62, 1.12), (0.0, 1.14)]),
        (1.98,   [(0.0, 0.185), (0.78, 0.195), (0.925, 0.40), (0.930, 0.74), (0.855, 1.005), (0.72, 1.085), (0.58, 1.105), (0.0, 1.125)]),
        (2.22,   [(0.0, 0.19), (0.77, 0.20), (0.905, 0.38), (0.908, 0.72), (0.835, 0.98), (0.69, 1.055), (0.54, 1.075), (0.0, 1.09)]),
        (2.43,   [(0.0, 0.19), (0.70, 0.21), (0.855, 0.36), (0.865, 0.68), (0.795, 0.94), (0.64, 1.015), (0.48, 1.035), (0.0, 1.05)]),
        (2.50,   [(0.0, 0.22), (0.58, 0.24), (0.74, 0.38), (0.755, 0.67), (0.69, 0.90), (0.55, 0.975), (0.40, 0.99), (0.0, 1.00)]),
    ]
    create_lofted_body("LowerBody_Shell", lower_stations, mats["paint"], parent=chassis, subdiv=2)

    # Sculpted curved roof & headliner cap
    roof_stations = [
        (-2.36, [(0.0, 1.84), (0.65, 1.83), (0.71, 1.87), (0.67, 1.91), (0.0, 1.925)]),
        (-2.05, [(0.0, 1.85), (0.68, 1.84), (0.735, 1.88), (0.695, 1.925), (0.0, 1.94)]),
        (-0.80, [(0.0, 1.86), (0.69, 1.85), (0.745, 1.89), (0.705, 1.935), (0.0, 1.95)]),
        (0.55,  [(0.0, 1.85), (0.68, 1.84), (0.735, 1.88), (0.69, 1.92), (0.0, 1.935)]),
        (0.95,  [(0.0, 1.81), (0.65, 1.80), (0.705, 1.83), (0.65, 1.87), (0.0, 1.885)]),
    ]
    create_lofted_body("Roof_Panel", roof_stations, mats["paint"], parent=chassis, subdiv=2)

    # Interior dark luxury roof headliner & visors (prevents sky bleed from inside Cockpit POV!)
    create_box("Interior_Headliner_Slab", (1.36, 3.12, 0.032), (0.0, -0.68, 1.825), mats["headliner"], parent=chassis)
    create_box("SunVisor_R", (0.44, 0.16, 0.022), (0.39, 0.86, 1.795), mats["headliner"], parent=chassis, bevel=0.006, rot=(-0.22, 0, 0))
    create_box("SunVisor_L", (0.44, 0.16, 0.022), (-0.39, 0.86, 1.795), mats["headliner"], parent=chassis, bevel=0.006, rot=(-0.22, 0, 0))

    # Rear aerodynamic roof spoiler + CHMSL LED brake light + rear wiper
    create_box("Rear_Spoiler", (1.42, 0.27, 0.072), (0.0, -2.38, 1.885), mats["paint"], parent=chassis, bevel=0.022)
    create_box("Rear_Spoiler_SideL", (0.055, 0.13, 0.42), (-0.72, -2.37, 1.66), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Rear_Spoiler_SideR", (0.055, 0.13, 0.42), (0.72, -2.37, 1.66), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Brake_CHMSL", (0.48, 0.028, 0.020), (0.0, -2.51, 1.882), mats["brake_led"], parent=chassis, bevel=0.004)
    create_box("Roof_Antenna", (0.044, 0.18, 0.065), (0.0, -1.85, 1.96), mats["paint"], parent=chassis, bevel=0.015, rot=(-0.22, 0, 0))

    # =========================================================================
    # 2. AUTHENTIC MINIVAN DUAL A-PILLAR + TRIANGULAR QUARTER WINDOW (三角窓!)
    #    + WINDSHIELD CERAMIC FRIT, ADAS CAMERA COVER, DASHCAM, & WIPERS
    # =========================================================================
    # Exact geometric vertices so A-pillars, windshield, triangular quarter window, & roof join seamlessly!
    # Cowl front corners (bottom of windshield): X=+-0.80, Y=1.60, Z=1.12
    # Roof header front corners (top of windshield): X=+-0.695, Y=0.95, Z=1.83
    ws_bl = (-0.80, 1.60, 1.12)
    ws_br = (0.80, 1.60, 1.12)
    ws_tr = (0.695, 0.95, 1.83)
    ws_tl = (-0.695, 0.95, 1.83)

    # Main Panoramic Windshield Glass (clean single quad panel with UVs for glare/reflection shader!)
    ws_mesh = bpy.data.meshes.new("Windshield_Glass")
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    v_ws = [bm.verts.new(p) for p in (ws_bl, ws_br, ws_tr, ws_tl)]
    f_ws = bm.faces.new(v_ws)
    for loop, uv in zip(f_ws.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv_l].uv = uv
    bm.to_mesh(ws_mesh)
    bm.free()
    ws_obj = bpy.data.objects.new("Windshield_Glass", ws_mesh)
    ws_obj.data.materials.append(mats["glass_windshield"])
    set_smooth(ws_obj)
    link_obj(ws_obj, chassis)

    # Black Ceramic Frit Borders framing Windshield (Top band, Left/Right edge strips, Center ADAS frit!)
    create_beam("Windshield_Frit_Top", (-0.70, 0.96, 1.815), (0.70, 0.96, 1.815), 0.04, 0.075, mats["frit_black"], parent=chassis, bevel=0.002)
    create_beam("Windshield_Frit_Bot", (-0.80, 1.59, 1.135), (0.80, 1.59, 1.135), 0.04, 0.070, mats["frit_black"], parent=chassis, bevel=0.002)
    create_beam("Windshield_Frit_L", (-0.795, 1.59, 1.125), (-0.69, 0.955, 1.825), 0.048, 0.022, mats["frit_black"], parent=chassis, bevel=0.002)
    create_beam("Windshield_Frit_R", (0.795, 1.59, 1.125), (0.69, 0.955, 1.825), 0.048, 0.022, mats["frit_black"], parent=chassis, bevel=0.002)
    # Central ceramic frit patch behind Safety Sense camera unit
    create_box("Windshield_Frit_ADAS", (0.24, 0.018, 0.22), (0.0, 1.03, 1.72), mats["frit_black"], parent=chassis, rot=(-0.74, 0, 0))

    # Toyota Safety Sense Trapezoidal ADAS Camera Housing + Compact Dashcam Silhouette (小型ドラレコ!)
    adas_mesh = bpy.data.meshes.new("ADAS_Camera_Housing")
    bm = bmesh.new()
    # Trapezoid hugging interior top-center windshield
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        # Wider at top (z > 0), narrower at bottom (z < 0)
        w_scale = 0.19 if v.co.z > 0 else 0.12
        v.co.x *= w_scale
        v.co.y *= 0.13
        v.co.z *= 0.16
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.012, segments=2, affect="EDGES", clamp_overlap=True)
    bm.to_mesh(adas_mesh)
    bm.free()
    adas_obj = bpy.data.objects.new("ADAS_Camera_Housing", adas_mesh)
    adas_obj.location = (0.0, 0.985, 1.745)
    adas_obj.rotation_euler = (-0.52, 0, 0)
    adas_obj.data.materials.append(mats["matte_plastic"])
    set_smooth(adas_obj)
    link_obj(adas_obj, chassis)

    # Compact Dashcam (小型ドラレコ) mounted neatly to the left of the ADAS housing!
    create_box("Dashcam_Mount", (0.032, 0.035, 0.042), (-0.145, 1.04, 1.735), mats["matte_plastic"], parent=chassis, bevel=0.005)
    create_box("Dashcam_Body", (0.072, 0.038, 0.044), (-0.145, 1.025, 1.698), mats["matte_plastic"], parent=chassis, bevel=0.009)
    create_box("Dashcam_LED", (0.008, 0.006, 0.008), (-0.122, 1.005, 1.695), mats["dashcam_led"], parent=chassis)

    # Wiper Blades peeking subtly at the bottom edge of the windshield!
    create_beam("Wiper_Blade_R", (0.06, 1.605, 1.148), (0.68, 1.595, 1.158), 0.016, 0.026, mats["matte_plastic"], parent=chassis, bevel=0.004)
    create_beam("Wiper_Blade_L", (-0.64, 1.595, 1.145), (-0.02, 1.608, 1.155), 0.016, 0.026, mats["matte_plastic"], parent=chassis, bevel=0.004)

    # Rear tailgate dark privacy glass (tapered inward cleanly to roof!)
    create_quad_panel(
        "Rear_Glass",
        [(-0.79, -2.41, 1.15), (0.79, -2.41, 1.15), (0.68, -2.30, 1.84), (-0.68, -2.30, 1.84)],
        mats["glass_privacy"],
        parent=chassis,
        thickness=0.018,
    )

    # Side Pillars, Triangular Quarter Glass (三角窓!), Side Windows, Chrome Beltline & Rounded Mirrors
    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        inward_tilt = -s * 0.145

        # 1) Slim Front A-Pillar (frames windshield cleanly)
        p_af_bot = (s * 0.815, 1.59, 1.11)
        p_af_top = (s * 0.705, 0.94, 1.845)
        create_beam(f"Pillar_A_Front_{side}", p_af_bot, p_af_top, 0.062, 0.074, mats["paint_black_trim"], parent=chassis, bevel=0.016)
        # Interior matte-fabric A-pillar trim
        create_beam(f"Pillar_A_Int_{side}", (s * 0.785, 1.56, 1.12), (s * 0.68, 0.93, 1.83), 0.048, 0.055, mats["headliner"], parent=chassis, bevel=0.012)

        # 2) Rear Structural A-Pillar (behind triangular quarter glass — classic Alphard silhouette!)
        p_ar_bot = (s * 0.855, 0.98, 1.12)
        p_ar_top = (s * 0.715, 0.86, 1.845)
        create_beam(f"Pillar_A_Rear_{side}", p_ar_bot, p_ar_top, 0.052, 0.068, mats["paint_black_trim"], parent=chassis, bevel=0.012)

        # 3) Authentic Transparent Triangular Front Quarter Window (三角窓!)
        q_pts = (
            [p_af_bot, p_ar_bot, p_ar_top, p_af_top]
            if s > 0
            else [p_ar_bot, p_af_bot, p_af_top, p_ar_top]
        )
        create_quad_panel(f"Glass_Quarter_{side}", q_pts, mats["glass_windshield"], parent=chassis, thickness=0.010)

        # 4) B, C, D Pillars & Roof Rail (tapering inward smoothly!)
        create_beam(f"Pillar_B_{side}", (s * 0.855, 0.14, 1.12), (s * 0.725, 0.14, 1.85), 0.055, 0.15, mats["paint_black_trim"], parent=chassis, bevel=0.012)
        create_beam(f"Pillar_C_{side}", (s * 0.855, -1.18, 1.12), (s * 0.725, -1.18, 1.85), 0.055, 0.13, mats["paint_black_trim"], parent=chassis, bevel=0.012)
        create_beam(f"Pillar_D_{side}", (s * 0.835, -2.32, 1.13), (s * 0.705, -2.24, 1.85), 0.065, 0.22, mats["paint_black_trim"], parent=chassis, bevel=0.015)

        create_box(f"Roof_Rail_{side}", (0.095, 3.24, 0.082), (s * 0.705, -0.68, 1.875), mats["paint"], parent=chassis, bevel=0.022)

        # Front door side window (clear lightly tinted so side mirrors are razor sharp from Cockpit POV!)
        create_box(
            f"Glass_FrontSide_{side}",
            (0.018, 0.80, 0.70),
            (s * 0.79, 0.56, 1.48),
            mats["glass_windshield"],
            parent=chassis,
            rot=(0.0, inward_tilt, 0),
        )
        # Rear sliding door & quarter high-reflection smoked privacy glass
        create_box(
            f"Glass_RearSide_{side}",
            (0.022, 2.34, 0.70),
            (s * 0.79, -1.04, 1.49),
            mats["glass_privacy"],
            parent=chassis,
            rot=(0.0, inward_tilt, 0),
        )

        # Signature 40-Series Chrome Beltline, Upper Window Chrome, Lower Sill Chrome & Handles
        create_box(f"Chrome_Beltline_{side}", (0.028, 3.30, 0.026), (s * 0.855, -0.58, 1.125), mats["chrome"], parent=chassis, bevel=0.006)
        create_box(f"Chrome_UpperWindow_{side}", (0.026, 3.12, 0.024), (s * 0.735, -0.68, 1.845), mats["chrome"], parent=chassis, bevel=0.005)
        create_box(f"Chrome_LowerSill_{side}", (0.030, 2.24, 0.036), (s * 0.915, 0.0, 0.24), mats["chrome"], parent=chassis, bevel=0.008)
        create_box(f"DoorHandle_Front_{side}", (0.036, 0.19, 0.036), (s * 0.925, 0.36, 0.98), mats["chrome"], parent=chassis, bevel=0.01)
        create_box(f"DoorHandle_Slide_{side}", (0.036, 0.19, 0.036), (s * 0.925, -0.18, 0.98), mats["chrome"], parent=chassis, bevel=0.01)

        # Smoothly Rounded Door-Mounted Aerodynamic Side Mirror!
        build_rounded_mirror(s, mats, parent=chassis)

        # Wheel Arch Dark Inner Liners
        for wy, label in ((1.50, "Front"), (-1.50, "Rear")):
            create_box(f"WheelWell_{label}_{side}", (0.32, 0.82, 0.44), (s * 0.77, wy, 0.43), mats["matte_plastic"], parent=chassis, bevel=0.06)

    # =========================================================================
    # 3. ICONIC 40-SERIES ALPHARD FRONT GRILLE & 3-EYE LED HEADLIGHTS
    # =========================================================================
    create_box("Front_Grille_Back", (1.28, 0.08, 0.68), (0.0, 2.455, 0.62), mats["paint_black_trim"], parent=chassis, bevel=0.02)

    row_z = [0.89, 0.77, 0.65, 0.53, 0.41]
    row_half_w = [0.60, 0.57, 0.53, 0.48, 0.43]
    for r_idx, (gz, hw_row) in enumerate(zip(row_z, row_half_w)):
        cols = 9 - (r_idx // 2) * 2
        for c in range(cols):
            t = (c / max(1, cols - 1)) * 2.0 - 1.0
            gx = t * hw_row
            gy = 2.505 - (gx * gx) * 0.14
            if r_idx in (0, 1) and abs(gx) < 0.085:
                continue
            create_box(
                f"Grille_Block_{r_idx}_{c}",
                (0.095, 0.036, 0.072),
                (gx, gy, gz),
                mats["dark_chrome"] if (r_idx + c) % 2 == 0 else mats["chrome"],
                parent=chassis,
                bevel=0.008,
                rot=(0.0, 0.0, -gx * 0.25),
            )

    create_box("Front_Emblem_Plate", (0.14, 0.03, 0.16), (0.0, 2.518, 0.83), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Front_Emblem_Crest", (0.10, 0.022, 0.11), (0.0, 2.532, 0.83), mats["chrome"], parent=chassis, bevel=0.008)
    create_box("Front_Lower_Lip", (1.64, 0.14, 0.055), (0.0, 2.43, 0.21), mats["paint_black_trim"], parent=chassis, bevel=0.015)
    create_box("Front_Chin_Chrome", (1.48, 0.04, 0.026), (0.0, 2.485, 0.24), mats["chrome"], parent=chassis, bevel=0.005)
    create_box("Front_License_Plate", (0.33, 0.018, 0.165), (0.0, 2.515, 0.43), mats["plate_white"], parent=chassis, bevel=0.003)
    create_box("Front_Plate_Digits", (0.22, 0.008, 0.068), (0.0, 2.525, 0.415), mats["plate_green"], parent=chassis)

    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        create_box(f"Headlight_Housing_{side}", (0.36, 0.16, 0.135), (s * 0.69, 2.38, 0.935), mats["paint_black_trim"], parent=chassis, bevel=0.02, rot=(0.0, 0.0, -s * 0.30))
        for eye in range(3):
            ex = s * (0.58 + eye * 0.095)
            ey = 2.455 - eye * 0.032
            create_box(f"Headlight_Eye_{side}_{eye}", (0.062, 0.032, 0.052), (ex, ey, 0.945), mats["headlight_led"], parent=chassis, bevel=0.008, rot=(0.0, 0.0, -s * 0.30))
        create_box(f"DRL_Blade_{side}", (0.34, 0.028, 0.020), (s * 0.69, 2.445, 0.882), mats["drl_led"], parent=chassis, bevel=0.004, rot=(0.0, 0.0, -s * 0.30))
        create_box(f"Front_Turn_{side}", (0.28, 0.026, 0.018), (s * 0.71, 2.435, 0.985), mats["turn_led_r"] if s > 0 else mats["turn_led_l"], parent=chassis, bevel=0.004, rot=(0.0, 0.0, -s * 0.30))
        create_box(f"Front_AirCurtain_{side}", (0.14, 0.08, 0.44), (s * 0.77, 2.38, 0.56), mats["paint_black_trim"], parent=chassis, bevel=0.015, rot=(0.0, 0.0, -s * 0.36))
        create_box(f"Front_FogBlade_{side}", (0.035, 0.04, 0.38), (s * 0.72, 2.43, 0.56), mats["chrome"], parent=chassis, bevel=0.006, rot=(0.0, 0.0, -s * 0.36))

    # =========================================================================
    # 4. MUSEUM-GRADE 40-SERIES REAR FASCIA (WINGED OLED TAIL LAMPS!)
    # =========================================================================
    create_box("Rear_Garnish_Center", (1.66, 0.06, 0.21), (0.0, -2.482, 1.075), mats["paint_black_trim"], parent=chassis, bevel=0.015)
    create_box("Rear_Chrome_Bar", (1.58, 0.024, 0.022), (0.0, -2.508, 1.158), mats["chrome"], parent=chassis, bevel=0.005)
    create_box("Rear_Emblem_Badge", (0.13, 0.020, 0.088), (0.0, -2.512, 1.080), mats["chrome"], parent=chassis, bevel=0.008)

    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        create_box(f"Tail_Housing_{side}", (0.56, 0.14, 0.23), (s * 0.62, -2.445, 1.075), mats["tail_lens_smoked"], parent=chassis, bevel=0.025, rot=(0.0, 0.0, s * 0.14))
        for tier, (tz, tw) in enumerate(((1.125, 0.52), (1.075, 0.46), (1.025, 0.38))):
            create_box(f"Tail_LED_{side}_{tier}", (tw, 0.026, 0.022), (s * (0.64 - tier * 0.02), -2.508, tz), mats["tail_led"], parent=chassis, bevel=0.005, rot=(0.0, 0.0, s * 0.12))
        create_box(f"Brake_Lamp_{side}", (0.24, 0.030, 0.135), (s * 0.74, -2.498, 1.075), mats["brake_led"], parent=chassis, bevel=0.008, rot=(0.0, 0.0, s * 0.18))
        create_box(f"Rear_Turn_{side}", (0.36, 0.024, 0.018), (s * 0.66, -2.510, 0.985), mats["turn_led_r"] if s > 0 else mats["turn_led_l"], parent=chassis, bevel=0.004, rot=(0.0, 0.0, s * 0.12))
        create_box(f"Rear_Reverse_{side}", (0.18, 0.022, 0.024), (s * 0.36, -2.510, 0.995), mats["reverse_led"], parent=chassis, bevel=0.004)
        create_box(f"Rear_Reflector_{side}", (0.036, 0.024, 0.18), (s * 0.80, -2.480, 0.45), mats["tail_led"], parent=chassis, bevel=0.005)
        create_box(f"Exhaust_Tip_{side}", (0.085, 0.14, 0.055), (s * 0.56, -2.42, 0.21), mats["chrome"], parent=chassis, bevel=0.015)

    create_box("Rear_Plate_Recess", (0.44, 0.04, 0.21), (0.0, -2.486, 0.78), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Rear_License_Plate", (0.33, 0.018, 0.165), (0.0, -2.506, 0.78), mats["plate_white"], parent=chassis, bevel=0.003)
    create_box("Rear_Plate_Digits", (0.22, 0.008, 0.068), (0.0, -2.516, 0.765), mats["plate_green"], parent=chassis)
    create_box("Rear_Diffuser", (1.42, 0.10, 0.12), (0.0, -2.445, 0.24), mats["matte_plastic"], parent=chassis, bevel=0.02)
    create_box("Rear_Bumper_Chrome", (1.36, 0.03, 0.024), (0.0, -2.498, 0.29), mats["chrome"], parent=chassis, bevel=0.005)
    create_box("Underbody_Floor", (1.54, 4.55, 0.06), (0.0, 0.0, 0.18), mats["matte_plastic"], parent=chassis)

    # =========================================================================
    # 5. SCULPTED LUXURY RHD INTERIOR COCKPIT (40-Series Executive Lounge!)
    # =========================================================================
    interior = create_empty("Interior_Cabin", (0, 0, 0), parent=chassis)

    # Sculpted Multi-Tier Matte Leather Dashboard (NOT a flat slab!)
    # 1) Deep forward upper cowl meeting base of windshield
    create_box("Dash_ForwardPad", (1.58, 0.58, 0.14), (0.0, 1.24, 1.07), mats["leather_matte"], parent=interior, bevel=0.04)
    # 2) Sculpted passenger-side stepped mid-deck + dark Uzukuri wood inlay + chrome air-vent strip
    create_box("Dash_LowerBody", (1.58, 0.44, 0.30), (0.0, 0.94, 0.92), mats["leather_matte"], parent=interior, bevel=0.04)
    create_box("Dash_UpperLip", (1.54, 0.24, 0.065), (0.0, 0.88, 1.115), mats["leather_matte"], parent=interior, bevel=0.026)
    create_box("Dash_WoodInlay", (1.48, 0.045, 0.062), (0.0, 0.735, 0.985), mats["wood_uzukuri"], parent=interior, bevel=0.01)
    create_box("Dash_ChromeAccent", (1.48, 0.022, 0.014), (0.0, 0.715, 0.952), mats["satin_silver"], parent=interior, bevel=0.003)

    # 3) Curved Raised Instrument Meter Binnacle Hood (arched luxury brow over RHD 12.3" TFT meter!)
    hood_mesh = bpy.data.meshes.new("Cluster_Hood_Curved")
    bm = bmesh.new()
    h_segs = 16
    rings = []
    for dy, scale_z in ((-0.15, 1.0), (0.0, 1.05), (0.18, 0.88)):
        ring = []
        for i in range(h_segs + 1):
            a = math.pi * (i / h_segs)
            rx = 0.255 * math.cos(a)
            rz = 0.115 * math.sin(a) * scale_z
            ring.append(bm.verts.new((rx, dy, rz)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        for i in range(h_segs):
            bm.faces.new((rings[k][i], rings[k][i + 1], rings[k + 1][i + 1], rings[k + 1][i]))
    # Solidify hood wall thickness cleanly
    ret = bmesh.ops.extrude_face_region(bm, geom=list(bm.faces))
    ev = [e for e in ret["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=ev, vec=(0, 0, 0.028))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(hood_mesh)
    bm.free()
    hood_obj = bpy.data.objects.new("Cluster_Hood_Curved", hood_mesh)
    hood_obj.location = (0.43, 0.88, 1.135)
    hood_obj.data.materials.append(mats["leather_matte"])
    set_smooth(hood_obj)
    link_obj(hood_obj, interior)

    # 12.3-inch Digital Instrument Cluster Screen (Clean UVs for subdued Night-Mode cluster texture!)
    cl_mesh = bpy.data.meshes.new("Cluster_Screen")
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    v_cl = [bm.verts.new(p) for p in ((-0.185, 0, -0.068), (0.185, 0, -0.068), (0.185, 0, 0.068), (-0.185, 0, 0.068))]
    f_cl = bm.faces.new(v_cl)
    for loop, uv in zip(f_cl.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv_l].uv = uv
    bm.to_mesh(cl_mesh)
    bm.free()
    cl_obj = bpy.data.objects.new("Cluster_Screen", cl_mesh)
    cl_obj.location = (0.43, 0.805, 1.135)
    cl_obj.rotation_euler = (-0.14, 0, 0)
    cl_obj.data.materials.append(mats["screen_cluster"])
    link_obj(cl_obj, interior)

    # 4) 14-Inch Floating Center Multimedia Navigation Display (Night-Mode Canvas Texture!)
    create_box("Center_Display_Frame", (0.37, 0.028, 0.225), (0.0, 0.785, 1.135), mats["paint_black_trim"], parent=interior, bevel=0.008, rot=(-0.10, 0, 0))
    nv_mesh = bpy.data.meshes.new("Center_Display_Screen")
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    v_nv = [bm.verts.new(p) for p in ((-0.168, 0, -0.098), (0.168, 0, -0.098), (0.168, 0, 0.098), (-0.168, 0, 0.098))]
    f_nv = bm.faces.new(v_nv)
    for loop, uv in zip(f_nv.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv_l].uv = uv
    bm.to_mesh(nv_mesh)
    bm.free()
    nv_obj = bpy.data.objects.new("Center_Display_Screen", nv_mesh)
    nv_obj.location = (0.0, 0.768, 1.135)
    nv_obj.rotation_euler = (-0.10, 0, 0)
    nv_obj.data.materials.append(mats["screen_navi"])
    link_obj(nv_obj, interior)

    # 5) Stepped Luxury Center Console Bridge + Satin Chrome Side Rails + Shift Lever
    create_box("Center_Console_Step", (0.34, 0.42, 0.24), (0.0, 0.68, 0.84), mats["leather_matte"], parent=interior, bevel=0.03)
    create_box("Center_Console_Main", (0.34, 1.10, 0.44), (0.0, 0.14, 0.66), mats["leather_matte"], parent=interior, bevel=0.035)
    create_box("Console_WoodTop", (0.28, 0.78, 0.024), (0.0, 0.34, 0.895), mats["wood_uzukuri"], parent=interior, bevel=0.006)
    create_box("Console_Rail_L", (0.018, 0.86, 0.022), (-0.165, 0.36, 0.898), mats["satin_silver"], parent=interior, bevel=0.005)
    create_box("Console_Rail_R", (0.018, 0.86, 0.022), (0.165, 0.36, 0.898), mats["satin_silver"], parent=interior, bevel=0.005)
    create_box("Shift_Knob", (0.044, 0.052, 0.105), (0.06, 0.56, 0.955), mats["leather_matte"], parent=interior, bevel=0.012, rot=(-0.18, 0, 0))
    create_box("Shift_Cap", (0.038, 0.040, 0.022), (0.06, 0.57, 1.005), mats["satin_silver"], parent=interior, bevel=0.006, rot=(-0.18, 0, 0))

    # 6) Digital Inner Rearview Mirror (hanging cleanly from ADAS stalk + UVs for bokeh mirror shader!)
    create_box("Inner_Mirror_Stalk", (0.026, 0.065, 0.075), (0.0, 0.97, 1.72), mats["matte_plastic"], parent=interior, bevel=0.005)
    create_box("Inner_Mirror_Body", (0.255, 0.024, 0.070), (0.0, 0.925, 1.675), mats["paint_black_trim"], parent=interior, bevel=0.009)
    im_mesh = bpy.data.meshes.new("Inner_Mirror_Glass")
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    v_im = [bm.verts.new(p) for p in ((-0.118, 0, -0.028), (0.118, 0, -0.028), (0.118, 0, 0.028), (-0.118, 0, 0.028))]
    f_im = bm.faces.new(v_im)
    for loop, uv in zip(f_im.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv_l].uv = uv
    bm.to_mesh(im_mesh)
    bm.free()
    im_obj = bpy.data.objects.new("Inner_Mirror_Glass", im_mesh)
    im_obj.location = (0.0, 0.911, 1.675)
    im_obj.data.materials.append(mats["mirror_glass"])
    link_obj(im_obj, interior)

    # Interior Door Upper Trim Pads (dark luxury leather bolsters along left/right cockpit doors)
    for s in (-1.0, 1.0):
        create_box(f"DoorTrim_Int_{s:.0f}", (0.08, 1.20, 0.34), (s * 0.82, 0.56, 0.96), mats["leather_matte"], parent=interior, bevel=0.02)

    # Luxury Executive Lounge Seats
    for sx in (-0.43, 0.43):
        for sy, lbl in ((0.18, "Front"), (-0.75, "Row2")):
            create_box(f"Seat_Base_{lbl}_{sx:.1f}", (0.50, 0.52, 0.16), (sx, sy, 0.62), mats["leather_camel"], parent=interior, bevel=0.04)
            create_box(f"Seat_Back_{lbl}_{sx:.1f}", (0.48, 0.15, 0.68), (sx, sy - 0.22, 1.00), mats["leather_camel"], parent=interior, bevel=0.04, rot=(-0.16, 0, 0))
            create_box(f"Seat_Headrest_{lbl}_{sx:.1f}", (0.26, 0.12, 0.22), (sx, sy - 0.27, 1.44), mats["leather_camel"], parent=interior, bevel=0.04)

    # Steering Column + Two-Tone Woodgrain & Leather Steering Wheel!
    create_box("Steering_Column", (0.11, 0.28, 0.11), (0.43, 0.72, 1.02), mats["matte_plastic"], parent=interior, bevel=0.02, rot=(0.30, 0, 0))
    build_two_tone_steering_wheel(mats, parent=chassis)

    # =========================================================================
    # 6. FOUR INDEPENDENT SUSPENSION HUBS + 19" WHEELS + CALIPERS
    # =========================================================================
    for code, wx, wy, is_right, is_front in (
        ("FL", -0.835, 1.50, False, True),
        ("FR",  0.835, 1.50, True,  True),
        ("RL", -0.835, -1.50, False, False),
        ("RR",  0.835, -1.50, True,  False),
    ):
        hub = create_empty(f"WheelHub_{code}", (wx, wy, 0.365), parent=root)
        build_caliper(f"Caliper_{code}", is_right, is_front, mats, parent=hub)
        build_wheel(f"Wheel_{code}", is_right, mats, parent=hub)

    # =========================================================================
    # 7. EXPORT GLB
    # =========================================================================
    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUTPUT_PATH,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
        export_tangents=False,
        export_texcoords=True,
    )
    print(f"[OK] Exported Upgraded Photorealistic Alphard GLB -> {OUTPUT_PATH} ({os.path.getsize(OUTPUT_PATH):,} bytes)")


if __name__ == "__main__":
    build_alphard()
