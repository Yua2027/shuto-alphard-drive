"""Master Blender 4.0 asset pipeline: builds all GLB assets into public/models/."""
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import build_alphard
import build_traffic
import build_shuto_props


def main():
    print("=== [1/3] Building 40-Series Toyota Alphard ===")
    build_alphard.build_alphard()
    print("=== [2/3] Building Shuto Traffic Vehicles ===")
    build_traffic.build_sedan(is_taxi=False)
    build_traffic.build_sedan(is_taxi=True)
    build_traffic.build_van()
    build_traffic.build_truck()
    print("=== [3/3] Building Shuto Expressway Props ===")
    build_shuto_props.build_jetfan()
    build_shuto_props.build_streetlamp()
    build_shuto_props.build_gantry()
    build_shuto_props.build_port_crane()
    build_shuto_props.build_emergency_box()
    print("=== ALL BLENDER ASSETS BUILT SUCCESSFULLY ===")


if __name__ == "__main__":
    main()
