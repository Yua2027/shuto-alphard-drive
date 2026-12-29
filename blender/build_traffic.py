"""
Blender 4.0 Procedural Modeling Script: Authentic Japanese Shuto Expressway Traffic Vehicles
Generates 4 distinct GLB vehicles:
  - traffic_sedan.glb (Toyota Crown / Lexus-style luxury sedan)
  - traffic_taxi.glb  (Tokyo Taxi with glowing roof lantern)
  - traffic_van.glb   (Toyota HiAce commercial white van)
  - traffic_truck.glb (Japanese 4-ton cab-over aluminum box truck)

Coordinate convention:
  Blender: +Y = Front, -Y = Rear, +X = Right, +Z = Up
  glTF (export_yup=True): -Z = Front, +Z = Rear, +X = Right, +Y = Up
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


def make_mat(name, color, metallic=0.0, roughness=0.4, coat=0.0, emission=None, emission_str=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color[:3], 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and emission_str > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_str
    return mat


def add_box(name, size, loc, mat, bevel=0.02, rot=(0, 0, 0), parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=2,
            affect="EDGES",
            clamp_overlap=True,
        )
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


def add_simple_wheel(name, loc, radius, width, tire_mat, rim_mat, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=24,
        radius1=radius,
        radius2=radius,
        depth=width,
        matrix=Matrix.Rotation(math.pi * 0.5, 4, "Y"),
    )
    bm.to_mesh(mesh)
    bm.free()
    w = bpy.data.objects.new(name, mesh)
    w.location = loc
    w.data.materials.append(tire_mat)
    for p in w.data.polygons:
        p.use_smooth = True
    bpy.context.scene.collection.objects.link(w)
    if parent:
        w.parent = parent

    # Rim disc
    rmesh = bpy.data.meshes.new(name + "_Rim")
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=18,
        radius1=radius * 0.65,
        radius2=radius * 0.65,
        depth=width + 0.014,
        matrix=Matrix.Rotation(math.pi * 0.5, 4, "Y"),
    )
    bm.to_mesh(rmesh)
    bm.free()
    r = bpy.data.objects.new(name + "_Rim", rmesh)
    r.data.materials.append(rim_mat)
    for p in r.data.polygons:
        p.use_smooth = True
    bpy.context.scene.collection.objects.link(r)
    r.parent = w
    return w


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


def common_mats():
    return {
        "glass": make_mat("Traffic_Glass", (0.02, 0.03, 0.04), metallic=0.25, roughness=0.05, coat=1.0),
        "trim": make_mat("Traffic_Trim", (0.04, 0.04, 0.045), roughness=0.55),
        "chrome": make_mat("Traffic_Chrome", (0.88, 0.90, 0.94), metallic=0.95, roughness=0.1),
        "tire": make_mat("Traffic_Tire", (0.03, 0.03, 0.032), roughness=0.85),
        "rim": make_mat("Traffic_Rim", (0.76, 0.78, 0.82), metallic=0.9, roughness=0.18),
        "headlight": make_mat("Traffic_Headlight", (0.98, 0.98, 1.0), roughness=0.05, emission=(1.0, 0.97, 0.90), emission_str=8.0),
        "taillight": make_mat("Traffic_Taillight", (0.85, 0.02, 0.02), roughness=0.08, emission=(1.0, 0.04, 0.02), emission_str=6.5),
        "plate_w": make_mat("Traffic_PlateW", (0.92, 0.94, 0.91), roughness=0.4, emission=(0.9, 0.9, 0.85), emission_str=0.4),
        "plate_g": make_mat("Traffic_PlateG", (0.03, 0.25, 0.10), roughness=0.4, emission=(0.05, 0.28, 0.12), emission_str=0.3),
    }


def build_sedan(is_taxi=False):
    clear_scene()
    m = common_mats()
    body_color = (0.02, 0.03, 0.065) if is_taxi else (0.58, 0.61, 0.65)
    paint = make_mat("BodyPaint", body_color, metallic=0.45, roughness=0.16, coat=0.95)
    root = bpy.data.objects.new("Vehicle_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # Lower body + trunk + hood
    add_box("Body_Lower", (1.82, 4.78, 0.68), (0, 0, 0.54), paint, bevel=0.09, parent=root)
    add_box("Cabin_Greenhouse", (1.56, 2.28, 0.56), (0, -0.15, 1.11), paint, bevel=0.10, parent=root)
    # Windows
    add_box("Windshield", (1.44, 0.08, 0.54), (0, 0.98, 1.10), m["glass"], bevel=0.01, rot=(0.68, 0, 0), parent=root)
    add_box("RearWindow", (1.42, 0.08, 0.52), (0, -1.26, 1.09), m["glass"], bevel=0.01, rot=(-0.72, 0, 0), parent=root)
    add_box("SideWindows", (1.59, 1.84, 0.40), (0, -0.14, 1.12), m["glass"], bevel=0.01, parent=root)

    # Front grille + headlights
    add_box("Grille", (0.98, 0.06, 0.34), (0, 2.38, 0.54), m["trim"], bevel=0.01, parent=root)
    add_box("Grille_Frame", (1.04, 0.04, 0.38), (0, 2.37, 0.54), m["chrome"], bevel=0.01, parent=root)
    for s in (-1, 1):
        add_box(f"Headlight_{s}", (0.34, 0.08, 0.11), (s * 0.66, 2.37, 0.68), m["headlight"], bevel=0.015, parent=root)
        add_box(f"Taillight_{s}", (0.44, 0.06, 0.13), (s * 0.62, -2.38, 0.74), m["taillight"], bevel=0.015, parent=root)
        add_box(f"Mirror_{s}", (0.16, 0.11, 0.09), (s * 0.94, 0.72, 0.94), paint, bevel=0.02, parent=root)

    add_box("Rear_Plate", (0.33, 0.02, 0.16), (0, -2.40, 0.56), m["plate_g"] if is_taxi else m["plate_w"], bevel=0.003, parent=root)

    if is_taxi:
        lantern_mat = make_mat("Taxi_Lantern", (0.98, 0.76, 0.15), roughness=0.15, emission=(1.0, 0.72, 0.12), emission_str=5.5)
        add_box("Taxi_RoofSign", (0.32, 0.14, 0.13), (0, 0.15, 1.44), lantern_mat, bevel=0.025, parent=root)
        stripe_mat = make_mat("Taxi_Stripe", (0.92, 0.72, 0.10), roughness=0.25)
        add_box("Taxi_SideStripe", (1.84, 4.30, 0.05), (0, 0.0, 0.66), stripe_mat, bevel=0.005, parent=root)

    for wx in (-0.82, 0.82):
        for wy in (1.42, -1.42):
            add_simple_wheel(f"Wheel_{wx:.1f}_{wy:.1f}", (wx, wy, 0.33), 0.33, 0.22, m["tire"], m["rim"], parent=root)

    export_glb("traffic_taxi.glb" if is_taxi else "traffic_sedan.glb")


def build_van():
    clear_scene()
    m = common_mats()
    paint = make_mat("Van_White", (0.86, 0.87, 0.88), metallic=0.08, roughness=0.22, coat=0.7)
    root = bpy.data.objects.new("Vehicle_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # Toyota HiAce silhouette: cab-over crisp box van
    add_box("Van_Body", (1.76, 4.68, 1.66), (0, 0, 1.06), paint, bevel=0.10, parent=root)
    add_box("Van_BumperF", (1.78, 0.16, 0.34), (0, 2.30, 0.38), m["trim"], bevel=0.03, parent=root)
    add_box("Van_BumperR", (1.78, 0.14, 0.30), (0, -2.30, 0.36), m["trim"], bevel=0.03, parent=root)
    add_box("Van_Windshield", (1.58, 0.08, 0.72), (0, 2.28, 1.46), m["glass"], bevel=0.01, rot=(0.24, 0, 0), parent=root)
    add_box("Van_SideGlass", (1.79, 3.60, 0.64), (0, -0.15, 1.45), m["glass"], bevel=0.01, parent=root)
    add_box("Van_RearGlass", (1.46, 0.04, 0.62), (0, -2.34, 1.45), m["glass"], bevel=0.01, parent=root)
    add_box("Van_Grille", (1.10, 0.05, 0.24), (0, 2.35, 0.84), m["trim"], bevel=0.01, parent=root)

    for s in (-1, 1):
        add_box(f"Van_HL_{s}", (0.28, 0.06, 0.18), (s * 0.68, 2.35, 0.86), m["headlight"], bevel=0.01, parent=root)
        add_box(f"Van_TL_{s}", (0.14, 0.06, 0.42), (s * 0.78, -2.35, 0.92), m["taillight"], bevel=0.01, parent=root)
    add_box("Van_Plate", (0.33, 0.02, 0.16), (0, -2.36, 0.66), m["plate_w"], bevel=0.003, parent=root)

    for wx in (-0.80, 0.80):
        for wy in (1.42, -1.38):
            add_simple_wheel(f"Wheel_{wx:.1f}_{wy:.1f}", (wx, wy, 0.34), 0.34, 0.21, m["tire"], m["rim"], parent=root)

    export_glb("traffic_van.glb")


def build_truck():
    clear_scene()
    m = common_mats()
    cab_paint = make_mat("Truck_Cab", (0.88, 0.90, 0.92), metallic=0.15, roughness=0.22, coat=0.6)
    alum_box = make_mat("Truck_AlumBox", (0.76, 0.79, 0.82), metallic=0.72, roughness=0.34)
    marker_red = make_mat("Truck_MarkerRed", (0.95, 0.08, 0.04), roughness=0.1, emission=(1.0, 0.08, 0.02), emission_str=5.5)
    marker_amber = make_mat("Truck_MarkerAmber", (0.98, 0.55, 0.05), roughness=0.1, emission=(1.0, 0.52, 0.02), emission_str=4.5)

    root = bpy.data.objects.new("Vehicle_Root", None)
    bpy.context.scene.collection.objects.link(root)

    # Chassis frame rails
    add_box("Truck_Frame", (1.65, 6.40, 0.26), (0, -0.1, 0.68), m["trim"], bevel=0.02, parent=root)
    # Cab-over Japanese forward cab
    add_box("Truck_Cab", (2.10, 1.75, 1.82), (0, 2.45, 1.56), cab_paint, bevel=0.10, parent=root)
    add_box("Truck_Windshield", (1.92, 0.06, 0.72), (0, 3.31, 1.98), m["glass"], bevel=0.01, rot=(0.12, 0, 0), parent=root)
    add_box("Truck_SideWin", (2.13, 1.15, 0.64), (0, 2.55, 1.96), m["glass"], bevel=0.01, parent=root)
    add_box("Truck_Grille", (1.55, 0.06, 0.40), (0, 3.33, 1.24), m["chrome"], bevel=0.015, parent=root)
    add_box("Truck_BumperF", (2.14, 0.18, 0.34), (0, 3.32, 0.72), m["chrome"], bevel=0.02, parent=root)

    # Aluminum corrugated cargo box (classic Japanese 4-ton wing/box body)
    add_box("Truck_CargoBox", (2.26, 4.95, 2.38), (0, -1.02, 2.08), alum_box, bevel=0.05, parent=root)
    # Rear steel underrun bumper + mudflaps
    add_box("Truck_BumperR", (2.18, 0.14, 0.20), (0, -3.45, 0.54), m["trim"], bevel=0.015, parent=root)
    add_box("Truck_PlateR", (0.44, 0.02, 0.22), (0, -3.48, 0.74), m["plate_g"], bevel=0.003, parent=root)

    for s in (-1, 1):
        # Headlights
        add_box(f"Truck_HL_{s}", (0.28, 0.06, 0.18), (s * 0.78, 3.34, 0.94), m["headlight"], bevel=0.01, parent=root)
        # Triple rear circular/rectangular taillights
        add_box(f"Truck_TL_{s}", (0.46, 0.06, 0.15), (s * 0.74, -3.48, 0.76), m["taillight"], bevel=0.01, parent=root)
        # Upper corner clearance markers (iconic Japanese truck lights in tunnels!)
        add_box(f"Truck_TopRear_{s}", (0.09, 0.07, 0.09), (s * 1.06, -3.49, 3.18), marker_red, bevel=0.01, parent=root)
        add_box(f"Truck_TopFront_{s}", (0.09, 0.07, 0.09), (s * 1.06, 1.46, 3.18), marker_amber, bevel=0.01, parent=root)
        # Side underrun bars
        add_box(f"Truck_SideBar_{s}", (0.06, 2.85, 0.10), (s * 1.06, -0.35, 0.52), m["chrome"], bevel=0.01, parent=root)
        add_box(f"Truck_SideBar2_{s}", (0.06, 2.85, 0.10), (s * 1.06, -0.35, 0.72), m["chrome"], bevel=0.01, parent=root)

    for wx in (-0.96, 0.96):
        add_simple_wheel(f"WheelF_{wx:.1f}", (wx, 2.15, 0.44), 0.44, 0.26, m["tire"], m["rim"], parent=root)
        add_simple_wheel(f"WheelR_{wx:.1f}", (wx, -1.95, 0.44), 0.44, 0.38, m["tire"], m["rim"], parent=root)

    export_glb("traffic_truck.glb")


if __name__ == "__main__":
    build_sedan(is_taxi=False)
    build_sedan(is_taxi=True)
    build_van()
    build_truck()
