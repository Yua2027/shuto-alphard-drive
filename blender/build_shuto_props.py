"""
Blender 4.0 Procedural Modeling Script: Shuto Expressway Infrastructure Props
Exports modular high-detail GLB props for instancing along Bayshore, Yamate Tunnel, & Shibuya:
  - prop_jetfan.glb      (Yamate Tunnel ceiling turbine jet fan)
  - prop_streetlamp.glb  (Japanese highway curved-arm LED streetlamp)
  - prop_gantry.glb      (Shuto steel box-truss overhead sign gantry)
  - prop_crane.glb       (Oi Container Terminal iconic red-and-white gantry crane)
  - prop_emergency.glb   (Yamate Tunnel red emergency phone & hydrant cabinet)
"""

import bpy
import bmesh
import math
import os
from mathutils import Matrix

MODELS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "public", "models")
)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, metallic=0.0, roughness=0.5, emission=None, emission_str=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color[:3], 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and emission_str > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_str
    return mat


def add_box(name, size, loc, mat, bevel=0.0, rot=(0, 0, 0), parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def add_cyl(name, r1, r2, depth, loc, mat, segs=20, rot=(0, 0, 0), cap=True, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    bpy.context.scene.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def export_glb(filename):
    path = os.path.join(MODELS_DIR, filename)
    os.makedirs(MODELS_DIR, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
    )
    print(f"[OK] Exported {filename} ({os.path.getsize(path):,} bytes)")


def build_jetfan():
    clear_scene()
    steel = make_mat("JetFan_Steel", (0.28, 0.30, 0.33), metallic=0.75, roughness=0.38)
    dark = make_mat("JetFan_Dark", (0.09, 0.10, 0.11), metallic=0.5, roughness=0.55)
    root = bpy.data.objects.new("JetFan_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # Outer cylindrical turbine shroud (aligned along Y = road direction)
    add_cyl("Fan_Shroud", 0.62, 0.62, 3.1, (0, 0, 0), steel, segs=24, rot=(math.pi * 0.5, 0, 0), cap=False, parent=root)
    # Flanged acoustic intake/exhaust rings
    add_cyl("Fan_RingF", 0.67, 0.67, 0.16, (0, 1.52, 0), dark, segs=24, rot=(math.pi * 0.5, 0, 0), cap=False, parent=root)
    add_cyl("Fan_RingR", 0.67, 0.67, 0.16, (0, -1.52, 0), dark, segs=24, rot=(math.pi * 0.5, 0, 0), cap=False, parent=root)
    # Inner motor hub
    add_cyl("Fan_Hub", 0.22, 0.22, 1.1, (0, 0, 0), dark, segs=16, rot=(math.pi * 0.5, 0, 0), cap=True, parent=root)
    # Ceiling suspension brackets
    add_box("Fan_MountF", (0.14, 0.26, 0.65), (0, 0.9, 0.85), dark, parent=root)
    add_box("Fan_MountR", (0.14, 0.26, 0.65), (0, -0.9, 0.85), dark, parent=root)
    export_glb("prop_jetfan.glb")


def build_streetlamp():
    clear_scene()
    galv = make_mat("Pole_Galvanized", (0.48, 0.51, 0.54), metallic=0.72, roughness=0.35)
    head_dark = make_mat("Lamp_Housing", (0.16, 0.18, 0.20), metallic=0.45, roughness=0.4)
    led_glow = make_mat("Lamp_LED", (1.0, 0.94, 0.82), roughness=0.1, emission=(1.0, 0.90, 0.72), emission_str=12.0)

    root = bpy.data.objects.new("StreetLamp_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # Tapered vertical mast (9.5m tall)
    add_cyl("Lamp_Pole", 0.13, 0.08, 9.2, (0, 0, 4.6), galv, segs=12, parent=root)
    add_box("Lamp_Base", (0.38, 0.38, 0.25), (0, 0, 0.125), galv, bevel=0.02, parent=root)
    # Curved cantilevered arm reaching toward roadway (-X direction)
    add_cyl("Lamp_Arm1", 0.075, 0.065, 1.8, (-0.75, 0, 9.55), galv, segs=10, rot=(0, -1.18, 0), parent=root)
    add_cyl("Lamp_Arm2", 0.065, 0.055, 1.6, (-2.25, 0, 9.85), galv, segs=10, rot=(0, -1.48, 0), parent=root)
    # Modern Japanese highway LED luminaire cobra head
    add_box("Lamp_Head", (0.92, 0.36, 0.14), (-3.15, 0, 9.86), head_dark, bevel=0.03, parent=root)
    add_box("Lamp_Emitter", (0.76, 0.28, 0.03), (-3.15, 0, 9.78), led_glow, parent=root)
    export_glb("prop_streetlamp.glb")


def build_gantry():
    clear_scene()
    steel = make_mat("Gantry_Steel", (0.34, 0.37, 0.40), metallic=0.68, roughness=0.42)
    root = bpy.data.objects.new("Gantry_Root", None)
    bpy.context.scene.collection.objects.link(root)

    span = 16.5  # spans 3-lane expressway cleanly
    h = 7.4
    # Left & Right dual tubular columns
    for s in (-1, 1):
        x = s * (span * 0.5)
        add_cyl(f"Col_A_{s}", 0.24, 0.22, h, (x, -0.35, h * 0.5), steel, segs=12, parent=root)
        add_cyl(f"Col_B_{s}", 0.24, 0.22, h, (x, 0.35, h * 0.5), steel, segs=12, parent=root)
        add_box(f"Col_Base_{s}", (0.7, 1.2, 0.35), (x, 0, 0.175), steel, bevel=0.02, parent=root)
        for z in (1.8, 3.6, 5.4, 7.1):
            add_box(f"Col_Tie_{s}_{z}", (0.12, 0.72, 0.12), (x, 0, z), steel, parent=root)

    # Overhead box truss (4 longitudinal chords)
    for dy in (-0.36, 0.36):
        for dz in (6.6, 7.5):
            add_cyl(f"Chord_{dy}_{dz}", 0.11, 0.11, span + 0.6, (0, dy, dz), steel, segs=10, rot=(0, math.pi * 0.5, 0), parent=root)
    # Cross struts along truss
    for i in range(-7, 8):
        x = i * 1.1
        add_box(f"Strut_V1_{i}", (0.08, 0.08, 0.9), (x, -0.36, 7.05), steel, parent=root)
        add_box(f"Strut_V2_{i}", (0.08, 0.08, 0.9), (x, 0.36, 7.05), steel, parent=root)
        add_box(f"Strut_H_{i}", (0.08, 0.72, 0.08), (x, 0, 7.5), steel, parent=root)
        add_box(f"Strut_HB_{i}", (0.08, 0.72, 0.08), (x, 0, 6.6), steel, parent=root)
    export_glb("prop_gantry.glb")


def build_port_crane():
    """Iconic Tokyo Port / Oi Container Terminal Red-and-White Gantry Crane (キリン)."""
    clear_scene()
    red = make_mat("Crane_Red", (0.76, 0.10, 0.08), metallic=0.25, roughness=0.42)
    white = make_mat("Crane_White", (0.90, 0.90, 0.92), metallic=0.15, roughness=0.45)
    dark = make_mat("Crane_Dark", (0.14, 0.15, 0.17), metallic=0.6, roughness=0.5)
    beacon = make_mat("Crane_Beacon", (1.0, 0.1, 0.05), emission=(1.0, 0.12, 0.05), emission_str=10.0)

    root = bpy.data.objects.new("PortCrane_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # 4 tall red-and-white striped portal legs (height ~52m!)
    for sx in (-1, 1):
        for sy in (-1, 1):
            for seg in range(5):
                z0 = seg * 10.0 + 5.0
                mat = red if seg % 2 == 0 else white
                add_box(f"Leg_{sx}_{sy}_{seg}", (1.6, 1.6, 10.0), (sx * 8.0, sy * 9.0, z0), mat, parent=root)
    # Cross beams
    add_box("Portal_Beam1", (17.5, 19.5, 2.2), (0, 0, 18.0), white, parent=root)
    add_box("Portal_Beam2", (17.5, 19.5, 2.6), (0, 0, 38.0), red, parent=root)
    # Upper A-frame apex
    add_box("Apex_L", (1.4, 1.4, 22.0), (0, -4.5, 58.0), red, rot=(0.24, 0, 0), parent=root)
    add_box("Apex_R", (1.4, 1.4, 22.0), (0, 4.5, 58.0), red, rot=(-0.24, 0, 0), parent=root)
    add_box("Apex_Cap", (3.2, 3.2, 2.2), (0, 0, 68.5), white, parent=root)
    add_box("Aviation_Light", (0.9, 0.9, 0.9), (0, 0, 70.2), beacon, parent=root)
    # Long horizontal cantilevered boom reaching out over Tokyo Bay (-X)
    add_box("Boom_Back", (32.0, 3.6, 2.6), (12.0, 0, 39.5), white, parent=root)
    add_box("Boom_Front1", (24.0, 3.4, 2.4), (-16.0, 0, 39.5), red, parent=root)
    add_box("Boom_Front2", (24.0, 3.0, 2.2), (-40.0, 0, 39.5), white, parent=root)
    # Machinery house + trolley
    add_box("Machinery_House", (11.0, 6.2, 4.6), (4.0, 0, 43.0), white, parent=root)
    add_box("Trolley_Cab", (3.4, 3.0, 2.6), (-22.0, 0, 36.8), dark, parent=root)
    # Stay cables from apex to boom
    add_cyl("Cable_Front", 0.22, 0.22, 56.0, (-22.0, 0, 54.0), dark, segs=6, rot=(0, -1.04, 0), parent=root)
    add_cyl("Cable_Back", 0.22, 0.22, 34.0, (12.0, 0, 54.0), dark, segs=6, rot=(0, 0.72, 0), parent=root)
    export_glb("prop_crane.glb")


def build_emergency_box():
    clear_scene()
    red = make_mat("Emerg_Red", (0.78, 0.08, 0.06), metallic=0.2, roughness=0.32)
    red_glow = make_mat("Emerg_RedLight", (1.0, 0.1, 0.05), emission=(1.0, 0.12, 0.06), emission_str=8.0)
    green_glow = make_mat("Emerg_ExitGreen", (0.08, 0.85, 0.35), emission=(0.08, 0.95, 0.38), emission_str=6.5)

    root = bpy.data.objects.new("EmergencyBox_Root", None)
    bpy.context.scene.collection.objects.link(root)

    add_box("Cabinet", (0.35, 1.35, 1.95), (0, 0, 1.15), red, bevel=0.02, parent=root)
    add_box("RedBeacon", (0.14, 0.22, 0.22), (0.14, 0, 2.28), red_glow, bevel=0.02, parent=root)
    add_box("ExitSign", (0.12, 0.90, 0.42), (0.14, 1.5, 2.55), green_glow, bevel=0.01, parent=root)
    export_glb("prop_emergency.glb")


if __name__ == "__main__":
    build_jetfan()
    build_streetlamp()
    build_gantry()
    build_port_crane()
    build_emergency_box()
