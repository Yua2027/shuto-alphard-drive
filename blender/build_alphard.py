"""
Blender 4.0 Procedural Modeling Script: 40-Series Toyota Alphard Executive Lounge
Exports high-detail PBR GLB with separated chassis, steerable/spinning 19" wheels,
brake assemblies, RHD interior cockpit, steering wheel, and dynamic light groups.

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
    coat_roughness=0.05,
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


def set_smooth_with_normals(obj):
    if obj.type != "MESH":
        return
    mesh = obj.data
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()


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
    set_smooth_with_normals(obj)
    return link_obj(obj, parent)


def create_lofted_body(name, stations, mat, parent=None, subdiv=1):
    """
    Create a symmetric closed lofted body shell from Y-stations.
    Each station: (y, [(x, z), ...]) ordered from bottom-center -> right side -> top-center.
    Mirrors automatically to left side.
    """
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    rings = []
    for y, pts in stations:
        # Full closed loop: start at bottom-center (0, z0), go up right side,
        # reach top-center (0, zN), then mirror back down left side.
        full_pts = []
        for x, z in pts:
            full_pts.append((x, y, z))
        for x, z in reversed(pts[1:-1]):
            full_pts.append((-x, y, z))
        ring = [bm.verts.new(p) for p in full_pts]
        rings.append(ring)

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

    # Cap front and back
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
    set_smooth_with_normals(obj)
    return obj


def build_wheel(name, is_right, mats, parent):
    """
    Builds a detailed 19-inch Alphard Executive Lounge multi-spoke machined wheel.
    Local origin = wheel center. Wheel rolls around X axis.
    """
    wheel_root = create_empty(name, (0, 0, 0), parent)

    tire_r = 0.365
    rim_r = 0.252
    tire_w = 0.235
    sign = 1.0 if is_right else -1.0

    # --- 1. Sculpted Tire Profile (Lathe around X axis) ---
    mesh = bpy.data.meshes.new(f"{name}_Tire")
    bm = bmesh.new()
    # Cross section (x_offset, radius)
    hw = tire_w * 0.5
    profile = [
        (-hw * 0.88, rim_r * 0.96),
        (-hw * 0.96, rim_r + 0.025),
        (-hw * 1.02, rim_r + 0.065),
        (-hw * 0.98, tire_r - 0.018),
        (-hw * 0.85, tire_r),
        (-hw * 0.45, tire_r + 0.002),
        (-hw * 0.40, tire_r - 0.005),  # tread groove
        (-hw * 0.34, tire_r + 0.002),
        (-hw * 0.04, tire_r + 0.002),
        (0.0, tire_r - 0.006),         # center groove
        (hw * 0.04, tire_r + 0.002),
        (hw * 0.34, tire_r + 0.002),
        (hw * 0.40, tire_r - 0.005),   # tread groove
        (hw * 0.45, tire_r + 0.002),
        (hw * 0.85, tire_r),
        (hw * 0.98, tire_r - 0.018),
        (hw * 1.02, rim_r + 0.065),
        (hw * 0.96, rim_r + 0.025),
        (hw * 0.88, rim_r * 0.96),
    ]
    segs = 40
    rings = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        ring = [bm.verts.new((px, pr * ca, pr * sa)) for px, pr in profile]
        rings.append(ring)

    n_p = len(profile)
    for i in range(segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs]
        for j in range(n_p):
            jn = (j + 1) % n_p
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    tire_obj = bpy.data.objects.new(f"{name}_Tire", mesh)
    tire_obj.data.materials.append(mats["tire"])
    set_smooth_with_normals(tire_obj)
    link_obj(tire_obj, wheel_root)

    # --- 2. Rim Barrel & Outer Lip ---
    barrel_mesh = bpy.data.meshes.new(f"{name}_Barrel")
    bm = bmesh.new()
    barrel_prof = [
        (-hw * 0.86, rim_r * 0.97),
        (-hw * 0.86, rim_r * 0.88),
        (hw * 0.82, rim_r * 0.88),
        (hw * 0.90, rim_r * 0.97),
        (hw * 0.92, rim_r * 1.005),
        (hw * 0.86, rim_r * 1.005),
    ]
    rings = []
    for i in range(36):
        ang = 2.0 * math.pi * i / 36
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new((px * sign, pr * ca, pr * sa)) for px, pr in barrel_prof])
    for i in range(36):
        r0 = rings[i]
        r1 = rings[(i + 1) % 36]
        for j in range(len(barrel_prof)):
            jn = (j + 1) % len(barrel_prof)
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(barrel_mesh)
    bm.free()
    barrel_obj = bpy.data.objects.new(f"{name}_Barrel", barrel_mesh)
    barrel_obj.data.materials.append(mats["rim_dark"])
    set_smooth_with_normals(barrel_obj)
    link_obj(barrel_obj, wheel_root)

    # --- 3. Multi-Spoke Machined Alloy Face (10 twin Y-spokes + center hub) ---
    spokes_mesh = bpy.data.meshes.new(f"{name}_Spokes")
    bm = bmesh.new()
    num_spokes = 10
    outer_x = sign * (hw * 0.84)
    inner_x = sign * (hw * 0.56)

    for s in range(num_spokes):
        base_ang = 2.0 * math.pi * s / num_spokes
        # Twin angled spoke blades
        for sub, twist in ((-1, -0.095), (1, 0.095)):
            a0 = base_ang + sub * 0.06
            a1 = base_ang + twist * 1.45
            r_in = 0.068
            r_out = rim_r * 0.96
            w_in = 0.011
            w_out = 0.015
            thick = 0.016

            # Build tapered 3D spoke prism
            p0 = Vector((inner_x, r_in * math.cos(a0), r_in * math.sin(a0)))
            p1 = Vector((outer_x, r_out * math.cos(a1), r_out * math.sin(a1)))
            t0 = Vector((0, -math.sin(a0), math.cos(a0)))
            t1 = Vector((0, -math.sin(a1), math.cos(a1)))
            nx = Vector((-sign * thick, 0, 0))

            v = [
                bm.verts.new(p0 - t0 * w_in),
                bm.verts.new(p0 + t0 * w_in),
                bm.verts.new(p1 + t1 * w_out),
                bm.verts.new(p1 - t1 * w_out),
                bm.verts.new(p0 - t0 * w_in + nx),
                bm.verts.new(p0 + t0 * w_in + nx),
                bm.verts.new(p1 + t1 * w_out + nx),
                bm.verts.new(p1 - t1 * w_out + nx),
            ]
            faces_idx = [
                (0, 1, 2, 3),
                (7, 6, 5, 4),
                (0, 4, 5, 1),
                (1, 5, 6, 2),
                (2, 6, 7, 3),
                (3, 7, 4, 0),
            ]
            for fi in faces_idx:
                bm.faces.new([v[k] for k in fi])

    # Center hub cap & lug ring
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=24,
        radius1=0.078,
        radius2=0.055,
        depth=0.045,
        matrix=Matrix.Translation((sign * hw * 0.62, 0, 0))
        @ Matrix.Rotation(math.pi * 0.5 * (-sign), 4, "Y"),
    )
    # 5 lug nuts
    for k in range(5):
        la = 2.0 * math.pi * k / 5.0
        bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=False,
            segments=6,
            radius1=0.011,
            radius2=0.010,
            depth=0.022,
            matrix=Matrix.Translation((sign * hw * 0.68, 0.052 * math.cos(la), 0.052 * math.sin(la)))
            @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        )

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(spokes_mesh)
    bm.free()
    spokes_obj = bpy.data.objects.new(f"{name}_Spokes", spokes_mesh)
    spokes_obj.data.materials.append(mats["rim_machined"])
    set_smooth_with_normals(spokes_obj)
    link_obj(spokes_obj, wheel_root)

    # --- 4. Ventilated Brake Rotor (spins with wheel) ---
    disc_mesh = bpy.data.meshes.new(f"{name}_BrakeDisc")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=32,
        radius1=0.175,
        radius2=0.175,
        depth=0.024,
        matrix=Matrix.Translation((sign * hw * 0.15, 0, 0))
        @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
    )
    bm.to_mesh(disc_mesh)
    bm.free()
    disc_obj = bpy.data.objects.new(f"{name}_BrakeDisc", disc_mesh)
    disc_obj.data.materials.append(mats["brake_disc"])
    set_smooth_with_normals(disc_obj)
    link_obj(disc_obj, wheel_root)

    return wheel_root


def build_caliper(name, is_right, is_front, mats, parent):
    sign = 1.0 if is_right else -1.0
    cal_y = -0.14 if is_front else 0.14
    create_box(
        name,
        (0.058, 0.115, 0.145),
        (sign * 0.022, cal_y, 0.03),
        mats["caliper"],
        parent=parent,
        bevel=0.012,
        segments=2,
    )


def build_alphard():
    clear_scene()

    # --- PBR Materials ---
    mats = {
        "paint": make_pbr_mat(
            "Alphard_PearlWhite",
            base_color=(0.91, 0.915, 0.93, 1.0),
            metallic=0.18,
            roughness=0.14,
            coat_weight=1.0,
            coat_roughness=0.03,
        ),
        "paint_black_trim": make_pbr_mat(
            "GlossBlack_Trim",
            base_color=(0.015, 0.016, 0.02, 1.0),
            metallic=0.1,
            roughness=0.08,
            coat_weight=0.9,
            coat_roughness=0.04,
        ),
        "matte_plastic": make_pbr_mat(
            "MattePlastic_Dark",
            base_color=(0.035, 0.038, 0.042, 1.0),
            metallic=0.0,
            roughness=0.72,
        ),
        "chrome": make_pbr_mat(
            "Brushed_Chrome",
            base_color=(0.92, 0.94, 0.97, 1.0),
            metallic=1.0,
            roughness=0.06,
        ),
        "dark_chrome": make_pbr_mat(
            "Dark_SputterChrome",
            base_color=(0.28, 0.30, 0.34, 1.0),
            metallic=0.95,
            roughness=0.14,
        ),
        "glass_windshield": make_pbr_mat(
            "Windshield_Glass",
            base_color=(0.06, 0.08, 0.10, 1.0),
            metallic=0.15,
            roughness=0.03,
            coat_weight=1.0,
            alpha=0.32,
            ior=1.52,
        ),
        "glass_privacy": make_pbr_mat(
            "Privacy_Glass",
            base_color=(0.015, 0.02, 0.026, 1.0),
            metallic=0.25,
            roughness=0.03,
            coat_weight=1.0,
            alpha=0.86,
            ior=1.52,
        ),
        "mirror_glass": make_pbr_mat(
            "Mirror_Glass",
            base_color=(0.82, 0.86, 0.90, 1.0),
            metallic=1.0,
            roughness=0.02,
        ),
        "tire": make_pbr_mat(
            "Tire_Rubber",
            base_color=(0.028, 0.029, 0.031, 1.0),
            metallic=0.0,
            roughness=0.82,
        ),
        "rim_machined": make_pbr_mat(
            "Alloy_Machined",
            base_color=(0.86, 0.88, 0.91, 1.0),
            metallic=0.96,
            roughness=0.12,
        ),
        "rim_dark": make_pbr_mat(
            "Alloy_DarkGunmetal",
            base_color=(0.09, 0.10, 0.12, 1.0),
            metallic=0.82,
            roughness=0.26,
        ),
        "brake_disc": make_pbr_mat(
            "Brake_Steel",
            base_color=(0.55, 0.56, 0.58, 1.0),
            metallic=0.92,
            roughness=0.32,
        ),
        "caliper": make_pbr_mat(
            "Brake_Caliper",
            base_color=(0.35, 0.37, 0.40, 1.0),
            metallic=0.75,
            roughness=0.35,
        ),
        "headlight_led": make_pbr_mat(
            "Headlight_LED",
            base_color=(0.95, 0.97, 1.0, 1.0),
            roughness=0.05,
            emission=(0.92, 0.96, 1.0),
            emission_strength=10.0,
        ),
        "drl_led": make_pbr_mat(
            "DRL_LED",
            base_color=(0.96, 0.98, 1.0, 1.0),
            roughness=0.05,
            emission=(0.90, 0.95, 1.0),
            emission_strength=6.5,
        ),
        "tail_led": make_pbr_mat(
            "Tail_LED",
            base_color=(0.75, 0.02, 0.02, 1.0),
            roughness=0.08,
            emission=(1.0, 0.04, 0.03),
            emission_strength=2.6,
        ),
        "brake_led": make_pbr_mat(
            "Brake_LED",
            base_color=(0.85, 0.02, 0.02, 1.0),
            roughness=0.08,
            emission=(1.0, 0.04, 0.02),
            emission_strength=1.4,
        ),
        "turn_led_l": make_pbr_mat(
            "TurnSignal_L_Mat",
            base_color=(0.35, 0.18, 0.02, 1.0),
            roughness=0.1,
            emission=(1.0, 0.45, 0.02),
            emission_strength=0.1,
        ),
        "turn_led_r": make_pbr_mat(
            "TurnSignal_R_Mat",
            base_color=(0.35, 0.18, 0.02, 1.0),
            roughness=0.1,
            emission=(1.0, 0.45, 0.02),
            emission_strength=0.1,
        ),
        "reverse_led": make_pbr_mat(
            "Reverse_LED",
            base_color=(0.85, 0.88, 0.92, 1.0),
            roughness=0.08,
            emission=(0.95, 0.97, 1.0),
            emission_strength=0.1,
        ),
        "tail_lens_smoked": make_pbr_mat(
            "Tail_SmokedLens",
            base_color=(0.10, 0.012, 0.012, 1.0),
            metallic=0.15,
            roughness=0.04,
            coat_weight=1.0,
            alpha=0.58,
        ),
        "plate_white": make_pbr_mat(
            "LicensePlate_White",
            base_color=(0.92, 0.93, 0.91, 1.0),
            roughness=0.35,
            emission=(0.90, 0.92, 0.88),
            emission_strength=0.14,
        ),
        "plate_green": make_pbr_mat(
            "LicensePlate_Green",
            base_color=(0.04, 0.28, 0.12, 1.0),
            roughness=0.45,
        ),
        "leather_dark": make_pbr_mat(
            "Interior_LeatherDark",
            base_color=(0.045, 0.042, 0.044, 1.0),
            roughness=0.58,
        ),
        "leather_camel": make_pbr_mat(
            "Interior_LeatherSunset",
            base_color=(0.24, 0.14, 0.09, 1.0),
            roughness=0.52,
        ),
        "wood_uzukuri": make_pbr_mat(
            "Interior_Woodgrain",
            base_color=(0.14, 0.08, 0.045, 1.0),
            metallic=0.05,
            roughness=0.22,
            coat_weight=0.7,
        ),
        "screen_navi": make_pbr_mat(
            "Interior_NaviScreen",
            base_color=(0.04, 0.09, 0.16, 1.0),
            roughness=0.08,
            emission=(0.18, 0.45, 0.85),
            emission_strength=1.4,
        ),
        "screen_cluster": make_pbr_mat(
            "Interior_ClusterScreen",
            base_color=(0.02, 0.04, 0.07, 1.0),
            roughness=0.08,
            emission=(0.35, 0.62, 0.95),
            emission_strength=1.2,
        ),
    }

    # --- Root Hierarchy ---
    root = create_empty("Alphard_Root", (0, 0, 0))
    chassis = create_empty("Body_Chassis", (0, 0, 0), parent=root)

    # =========================================================================
    # 1. SCULPTED 40-SERIES ALPHARD MAIN LOWER BODY + UPPER GREENHOUSE SHELL
    # =========================================================================
    # Built as a smooth lofted lower body (sill -> beltline -> hood/roof) so the
    # iconic boxy-yet-sculpted luxury MPV silhouette is razor sharp!
    # Stations: (y, [(x, z) from bottom-center up right side to top-center])
    lower_stations = [
        # Rear bumper lower valance
        (-2.495, [(0.0, 0.24), (0.68, 0.24), (0.84, 0.34), (0.86, 0.62), (0.85, 0.95), (0.76, 1.08), (0.0, 1.09)]),
        (-2.455, [(0.0, 0.21), (0.76, 0.22), (0.89, 0.36), (0.91, 0.68), (0.89, 1.04), (0.81, 1.12), (0.0, 1.13)]),
        # Rear quarter & tailgate shoulder
        (-2.22,  [(0.0, 0.19), (0.80, 0.20), (0.92, 0.38), (0.93, 0.72), (0.90, 1.08), (0.84, 1.14), (0.0, 1.14)]),
        # Rear wheel arch center (slightly wider fender flare)
        (-1.50,  [(0.0, 0.18), (0.81, 0.19), (0.945, 0.42), (0.95, 0.76), (0.91, 1.09), (0.85, 1.14), (0.0, 1.14)]),
        # Sliding door center (Z-sculpted crease)
        (-0.55,  [(0.0, 0.175), (0.81, 0.185), (0.925, 0.38), (0.935, 0.74), (0.90, 1.08), (0.84, 1.13), (0.0, 1.13)]),
        # Front door
        (0.55,   [(0.0, 0.175), (0.81, 0.185), (0.925, 0.38), (0.935, 0.74), (0.90, 1.07), (0.84, 1.12), (0.0, 1.12)]),
        # A-pillar base / cowl
        (1.08,   [(0.0, 0.18), (0.81, 0.19), (0.93, 0.40), (0.94, 0.75), (0.89, 1.08), (0.80, 1.14), (0.0, 1.17)]),
        # Front wheel arch & hood mid
        (1.55,   [(0.0, 0.185), (0.81, 0.195), (0.945, 0.42), (0.945, 0.76), (0.88, 1.04), (0.76, 1.12), (0.0, 1.16)]),
        # Hood front crest (bold upright Alphard brow)
        (2.18,   [(0.0, 0.19), (0.78, 0.20), (0.91, 0.38), (0.91, 0.72), (0.84, 0.99), (0.70, 1.06), (0.0, 1.09)]),
        # Front nose / grille surround
        (2.44,   [(0.0, 0.19), (0.70, 0.21), (0.85, 0.36), (0.86, 0.68), (0.80, 0.95), (0.64, 1.02), (0.0, 1.05)]),
        (2.50,   [(0.0, 0.23), (0.58, 0.25), (0.74, 0.38), (0.75, 0.68), (0.69, 0.91), (0.55, 0.98), (0.0, 1.00)]),
    ]
    create_lofted_body("LowerBody_Shell", lower_stations, mats["paint"], parent=chassis, subdiv=2)

    # --- Roof & Rear Tailgate Upper Surround (open cabin interior underneath!) ---
    # Roof panel (clean sleek curved roof from windshield header to rear spoiler)
    roof_stations = [
        (-2.36, [(0.0, 1.84), (0.66, 1.83), (0.72, 1.87), (0.68, 1.91), (0.0, 1.925)]),
        (-2.10, [(0.0, 1.85), (0.69, 1.84), (0.75, 1.88), (0.71, 1.925), (0.0, 1.94)]),
        (-0.80, [(0.0, 1.86), (0.71, 1.85), (0.76, 1.89), (0.72, 1.935), (0.0, 1.95)]),
        (0.50,  [(0.0, 1.85), (0.70, 1.84), (0.75, 1.88), (0.70, 1.92), (0.0, 1.935)]),
        (0.95,  [(0.0, 1.81), (0.67, 1.80), (0.72, 1.83), (0.66, 1.87), (0.0, 1.885)]),
    ]
    create_lofted_body("Roof_Panel", roof_stations, mats["paint"], parent=chassis, subdiv=1)

    # Rear roof aerodynamic spoiler + CHMSL high-mount LED brake light
    create_box("Rear_Spoiler", (1.44, 0.26, 0.075), (0.0, -2.38, 1.885), mats["paint"], parent=chassis, bevel=0.02)
    create_box("Rear_Spoiler_SideL", (0.06, 0.14, 0.42), (-0.74, -2.37, 1.66), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Rear_Spoiler_SideR", (0.06, 0.14, 0.42), (0.74, -2.37, 1.66), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Brake_CHMSL", (0.48, 0.03, 0.022), (0.0, -2.505, 1.882), mats["brake_led"], parent=chassis, bevel=0.004)

    # Shark-fin roof antenna
    create_box("Roof_Antenna", (0.045, 0.18, 0.065), (0.0, -1.85, 1.96), mats["paint"], parent=chassis, bevel=0.015, rot=(-0.22, 0, 0))

    # =========================================================================
    # 2. PILLARS, GREENHOUSE GLASS & CHROME BELTLINE (40-Series Z-Trim!)
    # =========================================================================
    # Windshield: rakes smoothly BACKWARD from hood cowl (+Y=1.55, Z=1.14) to roof header (+Y=0.92, Z=1.84)
    # In Blender right-hand rule around +X: -X rotation tilts +Z backward (-Y)!
    create_box(
        "Windshield_Glass",
        (1.48, 0.026, 0.96),
        (0.0, 1.24, 1.49),
        mats["glass_windshield"],
        parent=chassis,
        bevel=0.004,
        rot=(-0.72, 0, 0),
    )
    # Rear tailgate glass: slight forward rake (+X rotation tilts +Z forward toward roof spoiler!)
    create_box(
        "Rear_Glass",
        (1.40, 0.026, 0.68),
        (0.0, -2.365, 1.50),
        mats["glass_privacy"],
        parent=chassis,
        bevel=0.006,
        rot=(0.14, 0, 0),
    )

    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        # In Blender right-hand rule around +Y (forward):
        # For right side (s=+1), inward tilt means top (+Z) leans toward -X -> NEGATIVE Y rotation (-s * 0.15)!
        # For left side (s=-1), inward tilt means top (+Z) leans toward +X -> POSITIVE Y rotation (-s * 0.15)!
        inward_tilt = -s * 0.15

        # A-Pillar (rakes backward with windshield & tapers inward to roof rail!)
        create_box(
            f"Pillar_A_{side}",
            (0.09, 0.11, 0.98),
            (s * 0.77, 1.24, 1.49),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.02,
            rot=(-0.72, inward_tilt, 0),
        )
        # B-Pillar (signature 40-series sleek blacked-out pillar with inward tumblehome!)
        create_box(
            f"Pillar_B_{side}",
            (0.075, 0.18, 0.76),
            (s * 0.785, 0.18, 1.50),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.015,
            rot=(0.0, inward_tilt, 0),
        )
        # C-Pillar & D-Pillar (blacked-out floating roof effect tapering inward cleanly!)
        create_box(
            f"Pillar_C_{side}",
            (0.07, 0.15, 0.76),
            (s * 0.785, -1.18, 1.50),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.015,
            rot=(0.0, inward_tilt, 0),
        )
        create_box(
            f"Pillar_D_{side}",
            (0.085, 0.24, 0.76),
            (s * 0.765, -2.23, 1.50),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.02,
            rot=(0.12, inward_tilt, 0),
        )
        # Side roof rail (painted body color, cleanly joining top of tapered pillars!)
        create_box(
            f"Roof_Rail_{side}",
            (0.095, 3.28, 0.085),
            (s * 0.715, -0.70, 1.875),
            mats["paint"],
            parent=chassis,
            bevel=0.022,
        )
        # Front side glass (tapers inward matching A/B pillars!)
        create_box(
            f"Glass_FrontSide_{side}",
            (0.022, 0.96, 0.70),
            (s * 0.795, 0.66, 1.48),
            mats["glass_windshield"],
            parent=chassis,
            rot=(0.0, inward_tilt, 0),
        )
        # Rear sliding door & quarter privacy glass (flush dark tinted with inward tumblehome!)
        create_box(
            f"Glass_RearSide_{side}",
            (0.024, 2.26, 0.70),
            (s * 0.795, -1.04, 1.49),
            mats["glass_privacy"],
            parent=chassis,
            rot=(0.0, inward_tilt, 0),
        )
        # Iconic 40-Series Chrome Window Beltline Molding + Upper Window Chrome + Lower Sill Chrome
        create_box(
            f"Chrome_Beltline_{side}",
            (0.030, 3.18, 0.028),
            (s * 0.86, -0.58, 1.125),
            mats["chrome"],
            parent=chassis,
            bevel=0.006,
        )
        create_box(
            f"Chrome_UpperWindow_{side}",
            (0.026, 3.12, 0.026),
            (s * 0.74, -0.70, 1.845),
            mats["chrome"],
            parent=chassis,
            bevel=0.005,
        )
        create_box(
            f"Chrome_LowerSill_{side}",
            (0.032, 2.20, 0.038),
            (s * 0.905, 0.0, 0.245),
            mats["chrome"],
            parent=chassis,
            bevel=0.008,
        )
        # Sculpted Side Door Handles (Chrome)
        create_box(
            f"DoorHandle_Front_{side}",
            (0.038, 0.19, 0.038),
            (s * 0.925, 0.36, 0.98),
            mats["chrome"],
            parent=chassis,
            bevel=0.01,
        )
        create_box(
            f"DoorHandle_Slide_{side}",
            (0.038, 0.19, 0.038),
            (s * 0.925, -0.18, 0.98),
            mats["chrome"],
            parent=chassis,
            bevel=0.01,
        )
        # Aerodynamic Side Mirrors (with turn signal strip & mirror surface)
        create_box(
            f"Mirror_Stalk_{side}",
            (0.11, 0.09, 0.06),
            (s * 0.91, 0.96, 1.15),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.015,
        )
        create_box(
            f"Mirror_Housing_{side}",
            (0.19, 0.13, 0.135),
            (s * 1.00, 0.94, 1.21),
            mats["paint"],
            parent=chassis,
            bevel=0.032,
        )
        create_box(
            f"Mirror_Glass_{side}",
            (0.16, 0.015, 0.11),
            (s * 1.00, 0.878, 1.21),
            mats["mirror_glass"],
            parent=chassis,
            bevel=0.003,
        )
        create_box(
            f"Mirror_Turn_{side}",
            (0.13, 0.018, 0.016),
            (s * 1.02, 1.005, 1.21),
            mats["turn_led_r"] if s > 0 else mats["turn_led_l"],
            parent=chassis,
            bevel=0.003,
        )
        # Wheel Arch Dark Inner Liners (hides chassis behind wheels cleanly)
        for wy, label in ((1.50, "Front"), (-1.50, "Rear")):
            create_box(
                f"WheelWell_{label}_{side}",
                (0.32, 0.82, 0.44),
                (s * 0.77, wy, 0.43),
                mats["matte_plastic"],
                parent=chassis,
                bevel=0.06,
            )

    # =========================================================================
    # 3. ICONIC 40-SERIES ALPHARD FRONT GRILLE & 3-EYE LED HEADLIGHTS
    # =========================================================================
    # Dark gloss-black grille backing plate
    create_box("Front_Grille_Back", (1.28, 0.08, 0.68), (0.0, 2.455, 0.62), mats["paint_black_trim"], parent=chassis, bevel=0.02)

    # 40-Series Signature Faceted Block-Mesh Grille Matrix (5 rows x 9 columns!)
    row_z = [0.89, 0.77, 0.65, 0.53, 0.41]
    row_half_w = [0.60, 0.57, 0.53, 0.48, 0.43]
    for r_idx, (gz, hw_row) in enumerate(zip(row_z, row_half_w)):
        cols = 9 - (r_idx // 2) * 2
        for c in range(cols):
            t = (c / max(1, cols - 1)) * 2.0 - 1.0
            gx = t * hw_row
            # Curved forward sweep at center of grille
            gy = 2.505 - (gx * gx) * 0.14
            # Skip center badge area on top 2 rows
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

    # Front Alphard Emblem Crest & Surround
    create_box("Front_Emblem_Plate", (0.14, 0.03, 0.16), (0.0, 2.518, 0.83), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Front_Emblem_Crest", (0.10, 0.022, 0.11), (0.0, 2.532, 0.83), mats["chrome"], parent=chassis, bevel=0.008)

    # Lower front bumper intake, chrome chin blades, & front Japanese license plate
    create_box("Front_Lower_Lip", (1.62, 0.14, 0.055), (0.0, 2.43, 0.21), mats["paint_black_trim"], parent=chassis, bevel=0.015)
    create_box("Front_Chin_Chrome", (1.46, 0.04, 0.026), (0.0, 2.485, 0.24), mats["chrome"], parent=chassis, bevel=0.005)
    create_box("Front_License_Plate", (0.33, 0.018, 0.165), (0.0, 2.515, 0.43), mats["plate_white"], parent=chassis, bevel=0.003)
    create_box("Front_Plate_Digits", (0.22, 0.008, 0.068), (0.0, 2.525, 0.415), mats["plate_green"], parent=chassis)

    # Aggressive 3-Eye LED Headlights + DRL Light Blades + Corner Air Curtains
    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        # Recessed gloss-black headlight housing
        create_box(
            f"Headlight_Housing_{side}",
            (0.36, 0.16, 0.135),
            (s * 0.69, 2.38, 0.935),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.02,
            rot=(0.0, 0.0, -s * 0.30),
        )
        # 3 individual Bi-Beam LED projector eyes
        for eye in range(3):
            ex = s * (0.58 + eye * 0.095)
            ey = 2.455 - eye * 0.032
            create_box(
                f"Headlight_Eye_{side}_{eye}",
                (0.062, 0.032, 0.052),
                (ex, ey, 0.945),
                mats["headlight_led"],
                parent=chassis,
                bevel=0.008,
                rot=(0.0, 0.0, -s * 0.30),
            )
        # Signature upper & lower white DRL light guide strips
        create_box(
            f"DRL_Blade_{side}",
            (0.34, 0.028, 0.020),
            (s * 0.69, 2.445, 0.882),
            mats["drl_led"],
            parent=chassis,
            bevel=0.004,
            rot=(0.0, 0.0, -s * 0.30),
        )
        # Front sequential turn indicator strip
        create_box(
            f"Front_Turn_{side}",
            (0.28, 0.026, 0.018),
            (s * 0.71, 2.435, 0.985),
            mats["turn_led_r"] if s > 0 else mats["turn_led_l"],
            parent=chassis,
            bevel=0.004,
            rot=(0.0, 0.0, -s * 0.30),
        )
        # Vertical side bumper chrome boomerang & fog recess
        create_box(
            f"Front_AirCurtain_{side}",
            (0.14, 0.08, 0.44),
            (s * 0.77, 2.38, 0.56),
            mats["paint_black_trim"],
            parent=chassis,
            bevel=0.015,
            rot=(0.0, 0.0, -s * 0.36),
        )
        create_box(
            f"Front_FogBlade_{side}",
            (0.035, 0.04, 0.38),
            (s * 0.72, 2.43, 0.56),
            mats["chrome"],
            parent=chassis,
            bevel=0.006,
            rot=(0.0, 0.0, -s * 0.36),
        )

    # =========================================================================
    # 4. MUSEUM-GRADE REAR FASCIA (40-Series Winged OLED Tail Lamps!)
    # =========================================================================
    # Full-width gloss-black rear garnish bar connecting both tail lamps
    create_box("Rear_Garnish_Center", (1.66, 0.06, 0.21), (0.0, -2.478, 1.07), mats["paint_black_trim"], parent=chassis, bevel=0.015)
    # Chrome signature horizontal accent bar + ALPHARD metallic letter strip
    create_box("Rear_Chrome_Bar", (1.58, 0.025, 0.024), (0.0, -2.505, 1.155), mats["chrome"], parent=chassis, bevel=0.005)
    create_box("Rear_Emblem_Badge", (0.14, 0.022, 0.095), (0.0, -2.510, 1.075), mats["chrome"], parent=chassis, bevel=0.008)

    # Winged 3-tier OLED Tail Lamps + Brake Lamps + Sequential Turn + Reverse
    for s in (-1.0, 1.0):
        side = "R" if s > 0 else "L"
        # Outer smoked tail lamp housing wrap-around
        create_box(
            f"Tail_Housing_{side}",
            (0.56, 0.14, 0.23),
            (s * 0.62, -2.44, 1.075),
            mats["tail_lens_smoked"],
            parent=chassis,
            bevel=0.025,
            rot=(0.0, 0.0, s * 0.14),
        )
        # 3 Iconic feathered crimson OLED blades (always lit at night/tunnel)
        for tier, (tz, tw) in enumerate(((1.125, 0.52), (1.075, 0.46), (1.025, 0.38))):
            create_box(
                f"Tail_LED_{side}_{tier}",
                (tw, 0.028, 0.024),
                (s * (0.64 - tier * 0.02), -2.505, tz),
                mats["tail_led"],
                parent=chassis,
                bevel=0.005,
                rot=(0.0, 0.0, s * 0.12),
            )
        # Outer high-intensity Brake Lamp blocks (brighten dramatically on brake!)
        create_box(
            f"Brake_Lamp_{side}",
            (0.24, 0.032, 0.14),
            (s * 0.74, -2.495, 1.075),
            mats["brake_led"],
            parent=chassis,
            bevel=0.008,
            rot=(0.0, 0.0, s * 0.18),
        )
        # Sequential Rear Turn Indicator strip
        create_box(
            f"Rear_Turn_{side}",
            (0.36, 0.026, 0.020),
            (s * 0.66, -2.506, 0.985),
            mats["turn_led_r"] if s > 0 else mats["turn_led_l"],
            parent=chassis,
            bevel=0.004,
            rot=(0.0, 0.0, s * 0.12),
        )
        # Crisp white Reverse Lamp bar
        create_box(
            f"Rear_Reverse_{side}",
            (0.18, 0.024, 0.026),
            (s * 0.36, -2.506, 0.995),
            mats["reverse_led"],
            parent=chassis,
            bevel=0.004,
        )
        # Vertical lower bumper red reflector + chrome trim
        create_box(
            f"Rear_Reflector_{side}",
            (0.038, 0.024, 0.18),
            (s * 0.80, -2.475, 0.45),
            mats["tail_led"],
            parent=chassis,
            bevel=0.005,
        )
        # Dual tucked chrome exhaust tips
        create_box(
            f"Exhaust_Tip_{side}",
            (0.085, 0.14, 0.055),
            (s * 0.56, -2.42, 0.21),
            mats["chrome"],
            parent=chassis,
            bevel=0.015,
        )

    # Rear License Plate Recess + Illuminated Japanese Plate
    create_box("Rear_Plate_Recess", (0.44, 0.04, 0.21), (0.0, -2.482, 0.78), mats["paint_black_trim"], parent=chassis, bevel=0.01)
    create_box("Rear_License_Plate", (0.33, 0.018, 0.165), (0.0, -2.502, 0.78), mats["plate_white"], parent=chassis, bevel=0.003)
    create_box("Rear_Plate_Digits", (0.22, 0.008, 0.068), (0.0, -2.512, 0.765), mats["plate_green"], parent=chassis)
    # Rear lower diffuser & chrome bumper garnish
    create_box("Rear_Diffuser", (1.42, 0.10, 0.12), (0.0, -2.44, 0.24), mats["matte_plastic"], parent=chassis, bevel=0.02)
    create_box("Rear_Bumper_Chrome", (1.36, 0.03, 0.025), (0.0, -2.495, 0.29), mats["chrome"], parent=chassis, bevel=0.005)
    # Underbody floor pan
    create_box("Underbody_Floor", (1.54, 4.55, 0.06), (0.0, 0.0, 0.18), mats["matte_plastic"], parent=chassis)

    # =========================================================================
    # 5. JAPANESE RHD LUXURY INTERIOR COCKPIT (Driver on Right: X = +0.44)
    # =========================================================================
    interior = create_empty("Interior_Cabin", (0, 0, 0), parent=chassis)

    # Sculpted leather dashboard + woodgrain trim + stitched upper cowl
    create_box("Dash_Main", (1.56, 0.52, 0.34), (0.0, 0.96, 0.96), mats["leather_dark"], parent=interior, bevel=0.04)
    create_box("Dash_UpperCowl", (1.52, 0.42, 0.08), (0.0, 1.02, 1.13), mats["leather_dark"], parent=interior, bevel=0.03)
    create_box("Dash_WoodTrim", (1.48, 0.05, 0.065), (0.0, 0.71, 0.98), mats["wood_uzukuri"], parent=interior, bevel=0.01)

    # 12.3-inch Digital Instrument Cluster Hood (Right side - RHD!)
    create_box("Cluster_Hood", (0.44, 0.22, 0.18), (0.43, 0.80, 1.12), mats["leather_dark"], parent=interior, bevel=0.03)
    create_box("Cluster_Screen", (0.36, 0.02, 0.125), (0.43, 0.72, 1.10), mats["screen_cluster"], parent=interior, rot=(-0.18, 0, 0))

    # 14-inch Center Multimedia Navigation Display (floating tablet style!)
    create_box("Center_Display_Frame", (0.36, 0.032, 0.22), (0.0, 0.72, 1.10), mats["paint_black_trim"], parent=interior, bevel=0.008, rot=(-0.12, 0, 0))
    create_box("Center_Display_Screen", (0.33, 0.012, 0.19), (0.0, 0.703, 1.10), mats["screen_navi"], parent=interior, rot=(-0.12, 0, 0))

    # Center console & electronic shift knob
    create_box("Center_Console", (0.32, 1.15, 0.46), (0.0, 0.22, 0.66), mats["leather_dark"], parent=interior, bevel=0.03)
    create_box("Console_WoodTop", (0.28, 0.78, 0.025), (0.0, 0.34, 0.895), mats["wood_uzukuri"], parent=interior, bevel=0.006)
    create_box("Shift_Knob", (0.045, 0.055, 0.11), (0.06, 0.56, 0.95), mats["chrome"], parent=interior, bevel=0.012, rot=(-0.18, 0, 0))

    # Interior Rearview Mirror (digital inner mirror!)
    create_box("Inner_Mirror_Stalk", (0.03, 0.06, 0.08), (0.0, 0.92, 1.77), mats["matte_plastic"], parent=interior)
    create_box("Inner_Mirror_Body", (0.26, 0.03, 0.075), (0.0, 0.89, 1.71), mats["paint_black_trim"], parent=interior, bevel=0.008)
    create_box("Inner_Mirror_Glass", (0.24, 0.008, 0.062), (0.0, 0.873, 1.71), mats["mirror_glass"], parent=interior)

    # Luxury Executive Lounge Seats (Front pair + 2nd row visible through glass)
    for sx in (-0.43, 0.43):
        for sy, lbl in ((0.18, "Front"), (-0.75, "Row2")):
            create_box(f"Seat_Base_{lbl}_{sx:.1f}", (0.50, 0.52, 0.16), (sx, sy, 0.62), mats["leather_camel"], parent=interior, bevel=0.04)
            create_box(f"Seat_Back_{lbl}_{sx:.1f}", (0.48, 0.15, 0.68), (sx, sy - 0.22, 1.00), mats["leather_camel"], parent=interior, bevel=0.04, rot=(-0.16, 0, 0))
            create_box(f"Seat_Headrest_{lbl}_{sx:.1f}", (0.26, 0.12, 0.22), (sx, sy - 0.27, 1.44), mats["leather_camel"], parent=interior, bevel=0.04)

    # Steering Column & Rotating Steering Wheel (RHD at X = +0.43)
    create_box("Steering_Column", (0.11, 0.28, 0.11), (0.43, 0.72, 1.02), mats["matte_plastic"], parent=interior, bevel=0.02, rot=(0.30, 0, 0))
    steer_pivot = create_empty("Steering_Wheel", (0.43, 0.56, 1.055), parent=chassis)
    steer_pivot.rotation_euler = (0.34, 0.0, 0.0)

    # Steering Wheel Rim (Torus in XZ plane, rotated around local Y by Three.js)
    sw_mesh = bpy.data.meshes.new("SteeringWheel_Rim")
    bm = bmesh.new()
    rim_rad = 0.182
    tube_rad = 0.019
    seg_major = 36
    seg_minor = 12
    sw_rings = []
    for i in range(seg_major):
        a = 2.0 * math.pi * i / seg_major
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(seg_minor):
            b = 2.0 * math.pi * j / seg_minor
            r = rim_rad + tube_rad * math.cos(b)
            ring.append(bm.verts.new((r * ca, tube_rad * math.sin(b), r * sa)))
        sw_rings.append(ring)
    for i in range(seg_major):
        r0 = sw_rings[i]
        r1 = sw_rings[(i + 1) % seg_major]
        for j in range(seg_minor):
            jn = (j + 1) % seg_minor
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(sw_mesh)
    bm.free()
    sw_rim = bpy.data.objects.new("SteeringWheel_Rim", sw_mesh)
    sw_rim.data.materials.append(mats["leather_dark"])
    set_smooth_with_normals(sw_rim)
    link_obj(sw_rim, steer_pivot)

    # Steering Wheel Hub + 3 Spokes + Wood Top Accent
    create_box("Steering_Hub", (0.14, 0.06, 0.12), (0, 0.01, 0), mats["leather_dark"], parent=steer_pivot, bevel=0.025)
    create_box("Steering_Emblem", (0.045, 0.012, 0.032), (0, -0.024, 0.005), mats["chrome"], parent=steer_pivot, bevel=0.004)
    create_box("Steering_SpokeL", (0.12, 0.028, 0.036), (-0.11, 0.005, -0.01), mats["chrome"], parent=steer_pivot, bevel=0.006)
    create_box("Steering_SpokeR", (0.12, 0.028, 0.036), (0.11, 0.005, -0.01), mats["chrome"], parent=steer_pivot, bevel=0.006)
    create_box("Steering_SpokeB", (0.042, 0.028, 0.12), (0.0, 0.005, -0.11), mats["chrome"], parent=steer_pivot, bevel=0.006)

    # =========================================================================
    # 6. FOUR INDEPENDENT SUSPENSION HUBS + 19" WHEELS + CALIPERS
    # =========================================================================
    wheel_configs = [
        ("FL", -0.805, 1.50, False, True),
        ("FR",  0.805, 1.50, True,  True),
        ("RL", -0.805, -1.50, False, False),
        ("RR",  0.805, -1.50, True,  False),
    ]
    for code, wx, wy, is_right, is_front in wheel_configs:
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
    print(f"[OK] Exported Alphard GLB -> {OUTPUT_PATH} ({os.path.getsize(OUTPUT_PATH):,} bytes)")


if __name__ == "__main__":
    build_alphard()
