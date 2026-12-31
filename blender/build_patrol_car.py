"""
Blender 4.0 Procedural Modeling Script:
Photorealistic 警視庁 高速道路交通警察隊 220系クラウン パトカー (Japanese Highway Patrol Car)
  - Sleek 3-box sculpted sports sedan shell (4.91m x 1.80m x 1.46m) with hollow RHD cockpit
  - Iconic Japanese Panda two-tone livery (Police_White upper + Police_Black lower skirt/bumpers)
  - Door-mounted Police_DoorDecal_L/R panels (for razor-sharp "警視庁" kanji texture in Three.js)
  - Golden 旭日章 (Japanese Police Emblem) on front honeycomb grille
  - Authentic V-shaped boomerang red LED roof lightbar (Siren_Red_L / Siren_Red_R / Siren_Center)
  - Front grille LED flashers (Siren_Front_L / Siren_Front_R) + rear trunk TL whip antenna
  - Full RHD Driver Cockpit POV: matte-leather dash, curved cluster hood, patrol radar/navi screen,
    red siren controller console, 3-spoke sport steering wheel, windshield frit/ADAS/wipers, bokeh mirrors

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
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "patrol_car.glb")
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
            offset=min(bevel, size[0] * 0.4, size[1] * 0.4, size[2] * 0.4),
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


def create_uv_quad(name, verts_3d, mat, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    v = [bm.verts.new(p) for p in verts_3d]
    face = bm.faces.new(v)
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def build_lofted_shell(name, stations, mat, parent=None, close_ends=True):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for y_pos, pts in stations:
        ring = [bm.verts.new((px, y_pos, pz)) for px, pz in pts]
        rings.append(ring)

    n_pts = len(rings[0])
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_pts):
            jn = (j + 1) % n_pts
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    if close_ends:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def sedan_half_profile(hw_bot, hw_mid, hw_top, z_bot, z_mid, z_top, is_cabin=False):
    """Symmetric 14-point cross-section (7 right + 7 left) with hollow floor in cabin stations."""
    z_floor = 0.28
    if is_cabin:
        right = [
            (0.000, z_bot),
            (hw_bot * 0.78, z_bot),
            (hw_bot, z_bot + 0.06),
            (hw_mid, z_mid),
            (hw_top, z_top),
            (hw_top - 0.10, z_top - 0.03),
            (hw_top - 0.13, z_floor),
        ]
    else:
        right = [
            (0.000, z_bot),
            (hw_bot * 0.76, z_bot),
            (hw_bot, z_bot + 0.07),
            (hw_mid, z_mid),
            (hw_top, z_top - 0.02),
            (hw_top * 0.56, z_top + 0.015),
            (0.000, z_top + 0.025),
        ]
    left = [(-px, pz) for px, pz in reversed(right)]
    return right + left


def build_sport_wheel(name, is_right, mats, parent):
    """18-inch Toyota Crown RS patrol sport multi-spoke alloy wheel with ventilated disc."""
    wheel_root = create_empty(name, (0, 0, 0), parent)
    sign = 1.0 if is_right else -1.0

    tire_r = 0.345
    rim_r = 0.238
    hw = 0.118

    # Tire torus profile
    tire_mesh = bpy.data.meshes.new(f"{name}_Tire")
    bm = bmesh.new()
    profile = [
        (-hw * 0.85, rim_r),
        (-hw, rim_r + 0.038),
        (-hw * 1.01, tire_r - 0.022),
        (-hw * 0.88, tire_r),
        (0.0, tire_r + 0.004),
        (hw * 0.88, tire_r),
        (hw * 1.01, tire_r - 0.022),
        (hw, rim_r + 0.038),
        (hw * 0.85, rim_r),
    ]
    rings = []
    segs = 32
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
    bm.to_mesh(tire_mesh)
    bm.free()
    tire_obj = bpy.data.objects.new(f"{name}_Tire", tire_mesh)
    tire_obj.data.materials.append(mats["tire"])
    set_smooth(tire_obj)
    link_obj(tire_obj, wheel_root)

    # Rim barrel
    barrel_mesh = bpy.data.meshes.new(f"{name}_Barrel")
    bm = bmesh.new()
    bprof = [
        (-hw * 0.86, rim_r * 1.005),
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

    # 10 sport Y-spokes + center cap
    spokes_mesh = bpy.data.meshes.new(f"{name}_Spokes")
    bm = bmesh.new()
    outer_x = sign * (hw * 0.85)
    inner_x = sign * (hw * 0.56)
    for s in range(10):
        ang = 2.0 * math.pi * s / 10
        p0 = Vector((inner_x, 0.064 * math.cos(ang), 0.064 * math.sin(ang)))
        p1 = Vector((outer_x, rim_r * 0.96 * math.cos(ang), rim_r * 0.96 * math.sin(ang)))
        t0 = Vector((0, -math.sin(ang), math.cos(ang)))
        nx = Vector((-sign * 0.015, 0, 0))
        v = [
            bm.verts.new(p0 - t0 * 0.014),
            bm.verts.new(p0 + t0 * 0.014),
            bm.verts.new(p1 + t0 * 0.018),
            bm.verts.new(p1 - t0 * 0.018),
            bm.verts.new(p0 - t0 * 0.014 + nx),
            bm.verts.new(p0 + t0 * 0.014 + nx),
            bm.verts.new(p1 + t0 * 0.018 + nx),
            bm.verts.new(p1 - t0 * 0.018 + nx),
        ]
        for fi in ((0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
            bm.faces.new([v[k] for k in fi])

    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=20, radius1=0.070, radius2=0.050, depth=0.04,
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
        bm, cap_ends=True, cap_tris=False, segments=26, radius1=0.172, radius2=0.172, depth=0.022,
        matrix=Matrix.Translation((sign * hw * 0.14, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
    )
    bm.to_mesh(disc_mesh)
    bm.free()
    disc_obj = bpy.data.objects.new(f"{name}_BrakeDisc", disc_mesh)
    disc_obj.data.materials.append(mats["brake_disc"])
    set_smooth(disc_obj)
    link_obj(disc_obj, wheel_root)

    return wheel_root


def build_patrol_car():
    clear_scene()

    mats = {
        "police_white": make_pbr_mat(
            "Police_White",
            base_color=(0.94, 0.95, 0.97, 1.0),
            metallic=0.14,
            roughness=0.12,
            coat_weight=1.0,
            coat_roughness=0.05,
        ),
        "police_black": make_pbr_mat(
            "Police_Black",
            base_color=(0.014, 0.016, 0.020, 1.0),
            metallic=0.22,
            roughness=0.11,
            coat_weight=1.0,
            coat_roughness=0.05,
        ),
        "door_decal_l": make_pbr_mat(
            "Police_DoorDecal_L",
            base_color=(0.94, 0.95, 0.97, 1.0),
            metallic=0.10,
            roughness=0.16,
            coat_weight=0.9,
            alpha=0.99,
        ),
        "door_decal_r": make_pbr_mat(
            "Police_DoorDecal_R",
            base_color=(0.94, 0.95, 0.97, 1.0),
            metallic=0.10,
            roughness=0.16,
            coat_weight=0.9,
            alpha=0.99,
        ),
        "gold_crest": make_pbr_mat(
            "Police_GoldCrest",
            base_color=(0.94, 0.75, 0.22, 1.0),
            metallic=0.96,
            roughness=0.16,
        ),
        "paint_black_trim": make_pbr_mat(
            "GlossBlack_Trim",
            base_color=(0.012, 0.013, 0.016, 1.0),
            metallic=0.12,
            roughness=0.08,
            coat_weight=0.95,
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
            base_color=(0.92, 0.94, 0.98, 1.0),
            metallic=1.0,
            roughness=0.06,
        ),
        "satin_silver": make_pbr_mat(
            "Satin_Silver",
            base_color=(0.66, 0.68, 0.72, 1.0),
            metallic=0.88,
            roughness=0.24,
        ),
        "glass": make_pbr_mat(
            "Privacy_Glass",
            base_color=(0.016, 0.022, 0.030, 1.0),
            metallic=0.1,
            roughness=0.03,
            coat_weight=1.0,
            alpha=0.84,
        ),
        "windshield": make_pbr_mat(
            "Windshield_Clear",
            base_color=(0.05, 0.08, 0.11, 1.0),
            metallic=0.05,
            roughness=0.03,
            coat_weight=1.0,
            alpha=0.22,
        ),
        "mirror_glass": make_pbr_mat(
            "Mirror_Glass",
            base_color=(0.04, 0.05, 0.07, 1.0),
            metallic=0.95,
            roughness=0.04,
        ),
        "tire": make_pbr_mat("Tire_Rubber", base_color=(0.026, 0.027, 0.030, 1.0), roughness=0.85),
        "rim_dark": make_pbr_mat("Rim_Gunmetal", base_color=(0.12, 0.13, 0.15, 1.0), metallic=0.88, roughness=0.26),
        "rim_machined": make_pbr_mat("Rim_Machined", base_color=(0.86, 0.88, 0.91, 1.0), metallic=0.95, roughness=0.14),
        "brake_disc": make_pbr_mat("Brake_Disc", base_color=(0.45, 0.46, 0.49, 1.0), metallic=0.9, roughness=0.35),
        "caliper": make_pbr_mat("Brake_Caliper", base_color=(0.24, 0.26, 0.30, 1.0), metallic=0.72, roughness=0.32),
        # Automotive LEDs
        "headlight": make_pbr_mat("Headlight_LED", base_color=(1.0, 0.98, 0.96, 1.0), roughness=0.06, emission=(0.95, 0.97, 1.0), emission_strength=6.0),
        "drl": make_pbr_mat("DRL_LED", base_color=(0.96, 0.98, 1.0, 1.0), roughness=0.08, emission=(0.92, 0.96, 1.0), emission_strength=3.5),
        "tail": make_pbr_mat("Tail_LED", base_color=(0.75, 0.02, 0.02, 1.0), roughness=0.08, emission=(1.0, 0.05, 0.04), emission_strength=2.5),
        "brake": make_pbr_mat("Brake_LED", base_color=(0.85, 0.02, 0.02, 1.0), roughness=0.08, emission=(1.0, 0.04, 0.03), emission_strength=1.2),
        "turn_l": make_pbr_mat("TurnSignal_L_Mat", base_color=(0.95, 0.48, 0.02, 1.0), roughness=0.1, emission=(1.0, 0.55, 0.02), emission_strength=0.1),
        "turn_r": make_pbr_mat("TurnSignal_R_Mat", base_color=(0.95, 0.48, 0.02, 1.0), roughness=0.1, emission=(1.0, 0.55, 0.02), emission_strength=0.1),
        "reverse": make_pbr_mat("Reverse_LED", base_color=(0.9, 0.92, 0.95, 1.0), roughness=0.1, emission=(0.95, 0.97, 1.0), emission_strength=0.1),
        # Police Siren Red LEDs (independently animated L/R/Center + Front Grille!)
        "siren_l": make_pbr_mat("Siren_Red_L", base_color=(0.85, 0.04, 0.05, 1.0), roughness=0.06, coat_weight=1.0, emission=(1.0, 0.03, 0.05), emission_strength=0.6),
        "siren_r": make_pbr_mat("Siren_Red_R", base_color=(0.85, 0.04, 0.05, 1.0), roughness=0.06, coat_weight=1.0, emission=(1.0, 0.03, 0.05), emission_strength=0.6),
        "siren_center": make_pbr_mat("Siren_Center", base_color=(0.92, 0.94, 0.97, 1.0), roughness=0.08, emission=(1.0, 0.96, 0.90), emission_strength=0.2),
        "siren_front_l": make_pbr_mat("Siren_Front_L", base_color=(0.85, 0.04, 0.05, 1.0), roughness=0.08, emission=(1.0, 0.04, 0.04), emission_strength=0.2),
        "siren_front_r": make_pbr_mat("Siren_Front_R", base_color=(0.85, 0.04, 0.05, 1.0), roughness=0.08, emission=(1.0, 0.04, 0.04), emission_strength=0.2),
        # RHD Cockpit Materials
        "int_leather": make_pbr_mat("Interior_LeatherMatte", base_color=(0.042, 0.044, 0.050, 1.0), roughness=0.84),
        "int_headliner": make_pbr_mat("Interior_Headliner", base_color=(0.14, 0.14, 0.15, 1.0), roughness=0.92),
        "int_navi": make_pbr_mat("Interior_NaviScreen", base_color=(0.04, 0.08, 0.14, 1.0), roughness=0.14, emission=(0.12, 0.32, 0.60), emission_strength=0.8),
        "int_cluster": make_pbr_mat("Interior_ClusterScreen", base_color=(0.03, 0.05, 0.10, 1.0), roughness=0.14, emission=(0.14, 0.38, 0.72), emission_strength=0.9),
        "int_btn_glow": make_pbr_mat("Steering_ButtonGlow", base_color=(0.9, 0.95, 1.0, 1.0), roughness=0.25, emission=(0.85, 0.92, 1.0), emission_strength=1.4),
        "int_siren_red": make_pbr_mat("Siren_ConsoleGlow", base_color=(0.9, 0.1, 0.1, 1.0), roughness=0.25, emission=(1.0, 0.15, 0.1), emission_strength=1.8),
        "plate_bg": make_pbr_mat("Plate_White", base_color=(0.95, 0.96, 0.95, 1.0), roughness=0.25),
        "plate_num": make_pbr_mat("Plate_GreenText", base_color=(0.02, 0.30, 0.14, 1.0), roughness=0.35),
    }

    root = create_empty("PatrolCar_Root", (0, 0, 0))
    chassis = create_empty("Body_Chassis", (0, 0, 0), root)

    # =========================================================================
    # 1. LOWER BLACK SKIRT & BUMPERS (Iconic Japanese Patrol Car Panda Lower Half!)
    #    Z = 0.20 -> 0.60 (Jet Black Clearcoat!)
    # =========================================================================
    lower_stations = [
        # Rear bumper & diffuser
        (-2.45, sedan_half_profile(0.68, 0.78, 0.82, 0.24, 0.42, 0.59)),
        (-2.32, sedan_half_profile(0.76, 0.86, 0.88, 0.22, 0.42, 0.60)),
        (-1.82, sedan_half_profile(0.80, 0.89, 0.90, 0.21, 0.42, 0.60)),
        # Rear wheel arch relief (Y = -1.42)
        (-1.62, sedan_half_profile(0.74, 0.84, 0.90, 0.54, 0.57, 0.61)),
        (-1.42, sedan_half_profile(0.70, 0.80, 0.90, 0.57, 0.59, 0.61)),
        (-1.18, sedan_half_profile(0.74, 0.84, 0.90, 0.52, 0.56, 0.61)),
        # Side black lower doors (hollow cabin core!)
        (-0.98, sedan_half_profile(0.81, 0.89, 0.90, 0.20, 0.42, 0.60, is_cabin=True)),
        (0.00,  sedan_half_profile(0.82, 0.90, 0.90, 0.20, 0.42, 0.60, is_cabin=True)),
        (0.95,  sedan_half_profile(0.81, 0.89, 0.90, 0.20, 0.42, 0.60, is_cabin=True)),
        # Front wheel arch relief (Y = +1.42)
        (1.16,  sedan_half_profile(0.74, 0.84, 0.90, 0.52, 0.56, 0.61)),
        (1.42,  sedan_half_profile(0.70, 0.80, 0.90, 0.57, 0.59, 0.61)),
        (1.66,  sedan_half_profile(0.74, 0.84, 0.90, 0.50, 0.55, 0.61)),
        # Front aggressive Crown RS black bumper
        (1.88,  sedan_half_profile(0.80, 0.88, 0.89, 0.20, 0.42, 0.60)),
        (2.30,  sedan_half_profile(0.74, 0.84, 0.85, 0.20, 0.42, 0.59)),
        (2.46,  sedan_half_profile(0.62, 0.72, 0.75, 0.22, 0.42, 0.58)),
    ]
    build_lofted_shell("LowerBody_Black", lower_stations, mats["police_black"], chassis)

    # =========================================================================
    # 2. UPPER WHITE BODY SHELL (Hood, Upper Doors, Fenders, Trunk Deck!)
    #    Z = 0.59 -> 0.98 (Hollow across cabin Y = -0.85..+0.88!)
    # =========================================================================
    upper_stations = [
        # Trunk deck & rear fenders
        (-2.43, sedan_half_profile(0.81, 0.80, 0.72, 0.58, 0.79, 0.96)),
        (-2.22, sedan_half_profile(0.87, 0.86, 0.77, 0.59, 0.82, 0.99)),
        (-1.62, sedan_half_profile(0.90, 0.89, 0.80, 0.59, 0.83, 1.00)),
        (-1.18, sedan_half_profile(0.90, 0.89, 0.80, 0.59, 0.83, 1.00)),
        # Hollow cabin upper doors (Y = -0.90..+0.88)
        (-0.90, sedan_half_profile(0.90, 0.89, 0.81, 0.59, 0.82, 0.98, is_cabin=True)),
        (0.00,  sedan_half_profile(0.90, 0.89, 0.81, 0.59, 0.81, 0.97, is_cabin=True)),
        (0.88,  sedan_half_profile(0.90, 0.89, 0.81, 0.59, 0.80, 0.96, is_cabin=True)),
        # Long sculpted Crown RS hood sloping cleanly to nose
        (1.06,  sedan_half_profile(0.90, 0.89, 0.81, 0.59, 0.80, 0.96)),
        (1.42,  sedan_half_profile(0.90, 0.88, 0.79, 0.59, 0.79, 0.93)),
        (1.92,  sedan_half_profile(0.88, 0.85, 0.74, 0.58, 0.76, 0.87)),
        (2.30,  sedan_half_profile(0.84, 0.80, 0.67, 0.57, 0.72, 0.80)),
        (2.44,  sedan_half_profile(0.74, 0.70, 0.58, 0.56, 0.67, 0.73)),
    ]
    build_lofted_shell("UpperBody_White", upper_stations, mats["police_white"], chassis)

    # Underbody floor pan & wheel well liners
    create_box("Underbody_Floor", (1.46, 4.10, 0.08), (0.0, 0.0, 0.23), mats["matte_plastic"], chassis)
    for wy in (1.42, -1.42):
        for wx in (-0.70, 0.70):
            create_box(f"WheelWell_{wy}_{wx}", (0.28, 0.76, 0.42), (wx, wy, 0.46), mats["matte_plastic"], chassis)

    # =========================================================================
    # 3. DOOR "警視庁" DECAL PANELS (Crisp flush quads along white upper doors!)
    # =========================================================================
    # Left door (-X) facing outward (-X)
    create_uv_quad(
        "Police_DoorDecal_L",
        [
            (-0.902, -0.58, 0.63),
            (-0.902, 0.62, 0.63),
            (-0.870, 0.62, 0.91),
            (-0.870, -0.58, 0.91),
        ],
        mats["door_decal_l"],
        chassis,
    )
    # Right door (+X) facing outward (+X)
    create_uv_quad(
        "Police_DoorDecal_R",
        [
            (0.902, 0.62, 0.63),
            (0.902, -0.58, 0.63),
            (0.870, -0.58, 0.91),
            (0.870, 0.62, 0.91),
        ],
        mats["door_decal_r"],
        chassis,
    )

    # =========================================================================
    # 4. GREENHOUSE: ROOF, PILLARS, SIDE GLASS, WINDSHIELD, & REAR GLASS
    # =========================================================================
    # White sculpted coupe-sedan roof panel
    roof_stations = [
        (-1.05, [(-0.62, 1.41), (0.62, 1.41), (0.60, 1.44), (0.0, 1.46), (-0.60, 1.44)]),
        (-0.45, [(-0.65, 1.42), (0.65, 1.42), (0.63, 1.46), (0.0, 1.48), (-0.63, 1.46)]),
        (0.28,  [(-0.64, 1.41), (0.64, 1.41), (0.62, 1.45), (0.0, 1.47), (-0.62, 1.45)]),
        (0.54,  [(-0.62, 1.38), (0.62, 1.38), (0.60, 1.41), (0.0, 1.43), (-0.60, 1.41)]),
    ]
    build_lofted_shell("Roof_White", roof_stations, mats["police_white"], chassis)
    # Dark interior headliner
    create_box("Cabin_Headliner", (1.20, 1.48, 0.03), (0.0, -0.24, 1.40), mats["int_headliner"], chassis)

    # Structural A / B / C pillars (both sides)
    for s, tag in ((-1.0, "L"), (1.0, "R")):
        # Swept A-pillar (white exterior, dark inner trim)
        create_beam(f"APillar_{tag}", (s * 0.79, 1.00, 0.96), (s * 0.62, 0.52, 1.40), 0.070, 0.078, mats["police_white"], chassis)
        # B-pillar (gloss black)
        create_beam(f"BPillar_{tag}", (s * 0.80, -0.18, 0.97), (s * 0.64, -0.22, 1.43), 0.055, 0.095, mats["paint_black_trim"], chassis)
        # Fastback C-pillar (white)
        create_beam(f"CPillar_{tag}", (s * 0.78, -1.62, 0.99), (s * 0.61, -1.04, 1.41), 0.088, 0.12, mats["police_white"], chassis)
        # Chrome window beltline trim
        create_box(f"WindowTrim_{tag}", (0.02, 2.38, 0.022), (s * 0.825, -0.22, 0.97), mats["chrome"], chassis)
        # Door handles (chrome)
        create_box(f"Handle_F_{tag}", (0.028, 0.18, 0.032), (s * 0.885, 0.08, 0.86), mats["chrome"], chassis, bevel=0.008)
        create_box(f"Handle_R_{tag}", (0.028, 0.18, 0.032), (s * 0.885, -0.78, 0.87), mats["chrome"], chassis, bevel=0.008)

        # Side windows (smoked privacy glass)
        create_uv_quad(
            f"SideWindow_F_{tag}",
            [
                (s * 0.80, -0.18, 0.97),
                (s * 0.79, 0.96, 0.96),
                (s * 0.63, 0.50, 1.40),
                (s * 0.64, -0.21, 1.42),
            ] if s > 0 else [
                (s * 0.79, 0.96, 0.96),
                (s * 0.80, -0.18, 0.97),
                (s * 0.64, -0.21, 1.42),
                (s * 0.63, 0.50, 1.40),
            ],
            mats["glass"],
            chassis,
        )
        create_uv_quad(
            f"SideWindow_R_{tag}",
            [
                (s * 0.78, -1.52, 0.99),
                (s * 0.80, -0.22, 0.97),
                (s * 0.64, -0.24, 1.42),
                (s * 0.61, -1.03, 1.41),
            ] if s > 0 else [
                (s * 0.80, -0.22, 0.97),
                (s * 0.78, -1.52, 0.99),
                (s * 0.61, -1.03, 1.41),
                (s * 0.64, -0.24, 1.42),
            ],
            mats["glass"],
            chassis,
        )

        # Sporty rounded black door mirror + Bokeh Mirror Glass!
        create_box(f"MirrorArm_{tag}", (0.14, 0.08, 0.055), (s * 0.85, 0.68, 0.98), mats["paint_black_trim"], chassis, bevel=0.014)
        create_box(f"MirrorHousing_{tag}", (0.19, 0.11, 0.12), (s * 0.95, 0.66, 1.03), mats["police_black"], chassis, bevel=0.042, segments=3)
        create_uv_quad(
            f"Mirror_Glass_{tag}",
            [
                (s * 0.87, 0.602, 0.985),
                (s * 1.03, 0.602, 0.985),
                (s * 1.03, 0.602, 1.075),
                (s * 0.87, 0.602, 1.075),
            ] if s > 0 else [
                (s * 1.03, 0.602, 0.985),
                (s * 0.87, 0.602, 0.985),
                (s * 0.87, 0.602, 1.075),
                (s * 1.03, 0.602, 1.075),
            ],
            mats["mirror_glass"],
            chassis,
        )

    # Front Windshield (UV-mapped for optical glare & crash spiderweb cracks!)
    create_uv_quad(
        "Windshield_Glass",
        [
            (-0.77, 1.02, 0.96),
            (0.77, 1.02, 0.96),
            (0.61, 0.52, 1.40),
            (-0.61, 0.52, 1.40),
        ],
        mats["windshield"],
        chassis,
    )
    # Windshield black ceramic frit top band + ADAS camera cover + rearview mirror + peeking wipers
    create_box("Windshield_TopFrit", (1.24, 0.08, 0.065), (0.0, 0.54, 1.385), mats["frit_black"], chassis, rot=(-0.72, 0, 0))
    create_box("ADAS_CameraHousing", (0.16, 0.14, 0.085), (0.0, 0.58, 1.345), mats["frit_black"], chassis, bevel=0.015)
    create_box("Inner_Mirror_Body", (0.24, 0.035, 0.062), (0.0, 0.49, 1.285), mats["matte_plastic"], chassis, bevel=0.012)
    create_uv_quad(
        "Inner_Mirror_Glass",
        [(-0.105, 0.468, 1.262), (0.105, 0.468, 1.262), (0.105, 0.468, 1.308), (-0.105, 0.468, 1.308)],
        mats["mirror_glass"],
        chassis,
    )
    # Peeking windshield wipers
    create_box("Wiper_L", (0.58, 0.025, 0.022), (-0.28, 1.03, 0.975), mats["matte_plastic"], chassis, rot=(0, 0, -0.06))
    create_box("Wiper_R", (0.58, 0.025, 0.022), (0.26, 1.02, 0.975), mats["matte_plastic"], chassis, rot=(0, 0, 0.08))

    # Rear fastback window glass
    create_uv_quad(
        "Rear_Glass",
        [
            (0.75, -1.66, 0.99),
            (-0.75, -1.66, 0.99),
            (-0.60, -1.04, 1.41),
            (0.60, -1.04, 1.41),
        ],
        mats["glass"],
        chassis,
    )

    # =========================================================================
    # 5. ICONIC JAPANESE POLICE LIGHTBAR (V-Shaped Boomerang 散光式警光灯)
    #    + Front Grille LED Flashers + Golden 旭日章 Crest + Rear TL Antenna!
    # =========================================================================
    # Aerodynamic roof mounting base (white/silver riser box just like real Crown patrol cars!)
    create_box("Lightbar_BaseMount", (0.62, 0.34, 0.065), (0.0, 0.02, 1.495), mats["police_white"], chassis, bevel=0.018)
    create_box("Lightbar_Rail", (1.16, 0.10, 0.032), (0.0, 0.04, 1.535), mats["satin_silver"], chassis, bevel=0.01)

    # V-Shaped Boomerang Red Polycarbonate Lightbar Wings (Left & Right independent flash!)
    create_box("Lightbar_Lens_L", (0.56, 0.24, 0.115), (-0.34, 0.03, 1.595), mats["siren_l"], chassis, bevel=0.036, segments=3, rot=(0, 0, 0.20))
    create_box("Lightbar_Lens_R", (0.56, 0.24, 0.115), (0.34, 0.03, 1.595), mats["siren_r"], chassis, bevel=0.036, segments=3, rot=(0, 0, -0.20))
    # Center white/translucent speaker & strobe core
    create_box("Lightbar_CenterCore", (0.24, 0.22, 0.108), (0.0, 0.08, 1.592), mats["siren_center"], chassis, bevel=0.028)

    # Rear trunk patrol whip antenna (TLアンテナ) + roof sharkfin
    create_box("Roof_SharkFin", (0.055, 0.18, 0.068), (0.0, -0.78, 1.47), mats["police_white"], chassis, bevel=0.018)
    create_beam("Police_TL_Antenna", (0.54, -2.02, 0.99), (0.56, -2.14, 1.46), 0.012, 0.012, mats["paint_black_trim"], chassis, bevel=0.002)

    # =========================================================================
    # 6. CROWN RS SPORT GRILLE, GOLDEN 旭日章 EMBLEM, HEADLAMPS, & REAR LAMPS
    # =========================================================================
    # Aggressive Crown RS black mesh grille + chrome surround
    create_box("Front_Grille_Mesh", (1.02, 0.06, 0.34), (0.0, 2.435, 0.48), mats["paint_black_trim"], chassis, bevel=0.015)
    create_box("Front_Grille_TopChrome", (1.06, 0.04, 0.028), (0.0, 2.455, 0.65), mats["chrome"], chassis, bevel=0.008)
    create_box("Front_LowerSplitter", (1.58, 0.12, 0.04), (0.0, 2.42, 0.21), mats["paint_black_trim"], chassis, bevel=0.012)

    # Golden 旭日章 (Japanese Police Rising-Sun Crest) mounted proudly on the grille!
    crest_mesh = bpy.data.meshes.new("Police_GoldCrest_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=16, radius1=0.062, radius2=0.052, depth=0.024,
        matrix=Matrix.Rotation(math.pi * 0.5, 4, "X"),
    )
    bm.to_mesh(crest_mesh)
    bm.free()
    crest_obj = bpy.data.objects.new("Police_GoldCrest", crest_mesh)
    crest_obj.location = (0.0, 2.468, 0.58)
    crest_obj.data.materials.append(mats["gold_crest"])
    set_smooth(crest_obj)
    link_obj(crest_obj, chassis)

    # Front Grille Red LED Flashers (前面警光灯 L / R!)
    create_box("Front_Flasher_L", (0.14, 0.045, 0.058), (-0.30, 2.458, 0.56), mats["siren_front_l"], chassis, bevel=0.010)
    create_box("Front_Flasher_R", (0.14, 0.045, 0.058), (0.30, 2.458, 0.56), mats["siren_front_r"], chassis, bevel=0.010)

    # Sharp Crown RS Bi-Beam LED Headlights + L-shaped DRLs + Front Turn Signals
    for s, tag, tmat in ((-1.0, "L", mats["turn_l"]), (1.0, "R", mats["turn_r"])):
        create_box(f"Headlight_Housing_{tag}", (0.36, 0.16, 0.12), (s * 0.62, 2.36, 0.68), mats["paint_black_trim"], chassis, bevel=0.022, rot=(0, 0, -s * 0.24))
        create_box(f"Headlight_LED_{tag}", (0.28, 0.05, 0.068), (s * 0.62, 2.42, 0.69), mats["headlight"], chassis, bevel=0.012, rot=(0, 0, -s * 0.24))
        create_box(f"DRL_LED_{tag}", (0.32, 0.03, 0.022), (s * 0.61, 2.435, 0.64), mats["drl"], chassis, rot=(0, 0, -s * 0.24))
        create_box(f"Turn_Front_{tag}", (0.12, 0.03, 0.024), (s * 0.72, 2.40, 0.65), tmat, chassis, rot=(0, 0, -s * 0.24))

    # Front & Rear Japanese White License Plates (品川 800)
    create_box("Plate_Front", (0.33, 0.018, 0.165), (0.0, 2.465, 0.36), mats["plate_bg"], chassis, bevel=0.004)
    create_box("Plate_Front_Num", (0.22, 0.022, 0.065), (0.0, 2.468, 0.35), mats["plate_num"], chassis)
    create_box("Plate_Rear", (0.33, 0.018, 0.165), (0.0, -2.448, 0.66), mats["plate_bg"], chassis, bevel=0.004)
    create_box("Plate_Rear_Num", (0.22, 0.022, 0.065), (0.0, -2.452, 0.65), mats["plate_num"], chassis)

    # Crown RS Dual-Ring LED Tail Lamps, Brake Lamps, Reverse, & Quad Exhaust Tips!
    for s, tag, tmat in ((-1.0, "L", mats["turn_l"]), (1.0, "R", mats["turn_r"])):
        create_box(f"Tail_Housing_{tag}", (0.48, 0.12, 0.14), (s * 0.56, -2.38, 0.80), mats["paint_black_trim"], chassis, bevel=0.02, rot=(0, 0, s * 0.12))
        create_box(f"Tail_LED_{tag}", (0.42, 0.04, 0.042), (s * 0.56, -2.435, 0.83), mats["tail"], chassis, bevel=0.008, rot=(0, 0, s * 0.12))
        create_box(f"Brake_LED_{tag}", (0.32, 0.04, 0.050), (s * 0.60, -2.438, 0.78), mats["brake"], chassis, bevel=0.008, rot=(0, 0, s * 0.12))
        create_box(f"Turn_Rear_{tag}", (0.14, 0.04, 0.026), (s * 0.72, -2.425, 0.75), tmat, chassis, rot=(0, 0, s * 0.12))
        create_box(f"Reverse_Rear_{tag}", (0.12, 0.04, 0.028), (s * 0.38, -2.442, 0.76), mats["reverse"], chassis)
        # Dual chrome exhaust tips per side (Crown RS quad pipes!)
        for off in (-0.06, 0.06):
            create_box(f"Exhaust_{tag}_{off}", (0.075, 0.14, 0.055), (s * 0.56 + off, -2.44, 0.27), mats["chrome"], chassis, bevel=0.018)

    # =========================================================================
    # 7. RHD POLICE DRIVER COCKPIT INTERIOR
    # =========================================================================
    # Matte leather multi-tier dashboard + curved meter binnacle + center console + police siren amp!
    create_box("Dash_Main", (1.42, 0.52, 0.24), (0.0, 0.74, 0.84), mats["int_leather"], chassis, bevel=0.045, segments=3)
    create_box("Dash_UpperHood", (0.50, 0.38, 0.14), (0.38, 0.68, 0.96), mats["int_leather"], chassis, bevel=0.04, segments=3)
    create_box("Center_Console", (0.32, 1.12, 0.34), (0.0, 0.12, 0.56), mats["int_leather"], chassis, bevel=0.03)
    # Police Speed Radar / Patrol Navi Display + Red PATLITE Siren Control Unit!
    create_box("Navi_Bezel", (0.30, 0.04, 0.19), (0.0, 0.58, 0.92), mats["paint_black_trim"], chassis, bevel=0.010, rot=(-0.22, 0, 0))
    create_uv_quad(
        "Navi_Screen",
        [(-0.135, 0.556, 0.84), (0.135, 0.556, 0.84), (0.135, 0.592, 1.00), (-0.135, 0.592, 1.00)],
        mats["int_navi"],
        chassis,
    )
    create_box("Siren_Amp_Box", (0.20, 0.12, 0.08), (0.0, 0.54, 0.75), mats["matte_plastic"], chassis, bevel=0.008)
    create_box("Siren_Amp_RedBtn", (0.055, 0.02, 0.035), (-0.04, 0.478, 0.755), mats["int_siren_red"], chassis, bevel=0.004)
    # Digital Instrument Cluster screen
    create_uv_quad(
        "Cluster_Screen",
        [(0.18, 0.62, 0.87), (0.56, 0.62, 0.87), (0.56, 0.64, 0.985), (0.18, 0.64, 0.985)],
        mats["int_cluster"],
        chassis,
    )
    # Front Sport Bucket Seats (positioned back so Cockpit POV never clips!)
    for s, tag in ((-1.0, "L"), (1.0, "R")):
        create_box(f"SeatBase_{tag}", (0.48, 0.48, 0.14), (s * 0.38, -0.14, 0.42), mats["int_leather"], chassis, bevel=0.04)
        create_box(f"SeatBack_{tag}", (0.46, 0.14, 0.64), (s * 0.38, -0.36, 0.76), mats["int_leather"], chassis, bevel=0.04, rot=(-0.18, 0, 0))

    # Sport 3-Spoke Leather Police Steering Wheel (RHD at X = +0.38!)
    wheel_pivot = create_empty("Steering_Wheel", (0.38, 0.40, 0.88), chassis)
    wheel_pivot.rotation_euler = (0.32, 0.0, 0.0)
    # Torus wheel rim
    rim_mesh = bpy.data.meshes.new("Steering_Rim_Mesh")
    bm = bmesh.new()
    segs_major = 36
    segs_minor = 10
    R_maj = 0.175
    r_min = 0.0175
    rings = []
    for i in range(segs_major):
        a = 2.0 * math.pi * i / segs_major
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(segs_minor):
            b = 2.0 * math.pi * j / segs_minor
            cb, sb = math.cos(b), math.sin(b)
            x = (R_maj + r_min * cb) * ca
            y = r_min * sb
            z = (R_maj + r_min * cb) * sa
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for i in range(segs_major):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs_major]
        for j in range(segs_minor):
            jn = (j + 1) % segs_minor
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(rim_mesh)
    bm.free()
    rim_obj = bpy.data.objects.new("Steering_Rim", rim_mesh)
    rim_obj.data.materials.append(mats["int_leather"])
    set_smooth(rim_obj)
    link_obj(rim_obj, wheel_pivot)

    create_box("Steering_Hub", (0.125, 0.055, 0.115), (0.0, 0.01, -0.01), mats["int_leather"], wheel_pivot, bevel=0.025)
    create_box("Steering_Spoke_L", (0.13, 0.028, 0.042), (-0.10, 0.01, 0.0), mats["satin_silver"], wheel_pivot, bevel=0.008)
    create_box("Steering_Spoke_R", (0.13, 0.028, 0.042), (0.10, 0.01, 0.0), mats["satin_silver"], wheel_pivot, bevel=0.008)
    create_box("Steering_Spoke_B", (0.048, 0.028, 0.13), (0.0, 0.01, -0.10), mats["satin_silver"], wheel_pivot, bevel=0.008)
    create_box("Steering_Btns_L", (0.036, 0.012, 0.022), (-0.105, -0.008, 0.004), mats["int_btn_glow"], wheel_pivot)
    create_box("Steering_Btns_R", (0.036, 0.012, 0.022), (0.105, -0.008, 0.004), mats["int_btn_glow"], wheel_pivot)

    # =========================================================================
    # 8. FOUR 18-INCH CROWN RS SPORT WHEELS & HUBS (Exact AlphardRig node names!)
    # =========================================================================
    wheel_positions = [
        ("FL", (-0.805, 1.42, 0.345), False, True),
        ("FR", (0.805, 1.42, 0.345), True, True),
        ("RL", (-0.805, -1.42, 0.345), False, False),
        ("RR", (0.805, -1.42, 0.345), True, False),
    ]
    for code, loc, is_right, is_front in wheel_positions:
        hub = create_empty(f"WheelHub_{code}", loc, root)
        build_sport_wheel(f"Wheel_{code}", is_right, mats, hub)
        sign = 1.0 if is_right else -1.0
        create_box(
            f"Caliper_{code}",
            (0.055, 0.11, 0.135),
            (sign * 0.02, -0.135 if is_front else 0.135, 0.025),
            mats["caliper"],
            parent=hub,
            bevel=0.012,
        )

    # Export clean GLB
    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUTPUT_PATH,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
    )
    print(f"Exported Japanese Police Patrol Car GLB -> {OUTPUT_PATH}")


if __name__ == "__main__":
    build_patrol_car()
