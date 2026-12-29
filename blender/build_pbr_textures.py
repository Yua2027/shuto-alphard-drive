"""
High-Resolution Photorealistic PBR Texture Generator (NumPy + Pillow)
Upgraded for Real-Life Nighttime Shuto Expressway / GT7 & Dashcam Realism:
  - Dry fine-grained Japanese porous asphalt (zero wavy puddle artifacts!) with tire-track sheen & steel viaduct joints
  - Mottled Yamate Tunnel ceramic tile walls with per-panel seam weathering & subtle exhaust grime
  - Organic irregular Tokyo skyscraper windows with multi-temperature office lighting & dark mechanical floors
  - Fine synthetic stitched-leather grain normal map for the Alphard dashboard & steering wheel
  - Weathered concrete viaduct barrier maps
"""

import os
import numpy as np
from PIL import Image

TEX_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "public", "textures")
)
os.makedirs(TEX_DIR, exist_ok=True)


def fbm_tileable(h, w, scales=(4, 8, 16, 32, 64, 128), weights=(0.35, 0.25, 0.18, 0.12, 0.06, 0.04), seed=42):
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    for sc, wt in zip(scales, weights):
        grid = rng.random((sc, sc), dtype=np.float32)
        im = Image.fromarray((grid * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BICUBIC)
        acc += (np.asarray(im, dtype=np.float32) / 255.0) * wt
    acc += rng.normal(0.0, 0.025, (h, w)).astype(np.float32)
    return np.clip(acc, 0.0, 1.0)


def height_to_normal(height_map, strength=1.5):
    dx = (np.roll(height_map, -1, axis=1) - np.roll(height_map, 1, axis=1)) * strength
    dy = (np.roll(height_map, -1, axis=0) - np.roll(height_map, 1, axis=0)) * strength
    nz = np.ones_like(dx)
    length = np.sqrt(dx * dx + dy * dy + nz * nz)
    nx = (-dx / length) * 0.5 + 0.5
    ny = (-dy / length) * 0.5 + 0.5
    nz = (nz / length) * 0.5 + 0.5
    rgb = np.stack([nx, ny, nz], axis=-1)
    return (np.clip(rgb, 0.0, 1.0) * 255).astype(np.uint8)


def build_asphalt():
    """Dry, fine-grained Japanese porous drainage asphalt (排水性舗装) with subtle tire-track polish & steel joints."""
    H, W = 1024, 1024
    # Very gentle macro tone variation (NO wavy height blobs -> eliminates water-puddle look!)
    noise_macro = fbm_tileable(H, W, scales=(4, 8, 16), weights=(0.50, 0.30, 0.20), seed=101)
    # Crisp fine mineral aggregate micro-grain
    noise_fine = fbm_tileable(H, W, scales=(128, 256, 512), weights=(0.35, 0.35, 0.30), seed=205)
    rng = np.random.default_rng(309)
    grain = rng.normal(0.5, 0.16, (H, W)).astype(np.float32)
    grain = np.clip(grain, 0.0, 1.0)

    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]

    # Deep dry charcoal Japanese drainage asphalt
    base = 0.095 + noise_macro * 0.028 + noise_fine * 0.032 + (grain - 0.5) * 0.025

    # Tire wear tracks (轍) along 3 lanes (centers 0.20, 0.50, 0.80)
    wear = np.zeros((1, W), dtype=np.float32)
    for lc in (0.20, 0.50, 0.80):
        for off in (-0.052, 0.052):
            wear += np.exp(-((u - (lc + off)) / 0.030) ** 2)
    wear = np.clip(wear, 0.0, 1.0)
    # Slight longitudinal wear modulation so tracks feel organic, not sterile stripes
    wear_2d = wear * (0.82 + 0.18 * noise_macro)

    albedo_val = base - wear_2d * 0.018
    albedo = np.stack([
        albedo_val * 0.98,
        albedo_val * 1.00,
        albedo_val * 1.03,
    ], axis=-1)

    # Subtle mineral silica flecks
    fleck = (rng.random((H, W), dtype=np.float32) > 0.975).astype(np.float32) * 0.05
    albedo += fleck[..., None]

    # Dry porous asphalt roughness: matte aggregate (~0.80), subtly polished tire tracks (~0.56)
    # Keeps reflections softly diffused like real dry nighttime Shuto asphalt!
    roughness = 0.81 - wear_2d * 0.24 + (noise_macro - 0.5) * 0.09 + (grain - 0.5) * 0.08
    roughness = np.clip(roughness, 0.44, 0.94)

    # Japanese Expressway White Lane Markings (solid outer shoulders + crisp 8m/12m dashed dividers)
    edge_line = ((np.abs(u - 0.065) < 0.008) | (np.abs(u - 0.935) < 0.008)).astype(np.float32)
    dash_v = ((v % 0.5) < 0.21).astype(np.float32)
    lane_div = (((np.abs(u - 0.35) < 0.007) | (np.abs(u - 0.65) < 0.007)) * dash_v).astype(np.float32)
    paint_mask = np.clip((edge_line + lane_div) * (0.88 + grain * 0.14), 0.0, 1.0)

    paint_col = np.array([0.84, 0.85, 0.83], dtype=np.float32)
    albedo = albedo * (1.0 - paint_mask[..., None]) + paint_col * paint_mask[..., None]
    roughness = roughness * (1.0 - paint_mask) + 0.52 * paint_mask

    # Fine-grain micro normal ONLY (zero low-frequency puddle waves!)
    height = noise_fine * 0.55 + grain * 0.45 + paint_mask * 0.04
    normal = height_to_normal(height, strength=1.65)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "asphalt_albedo.jpg"), quality=92
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "asphalt_normal.png"))
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "asphalt_roughness.jpg"), quality=90
    )
    print("[OK] Generated dry fine-grained asphalt PBR maps")


def build_tunnel_wall():
    """Yamate Tunnel interior wall: per-panel mottled ceramic tiles + seam grime + ribbed dark concrete vault."""
    H, W = 1024, 1024
    noise_m = fbm_tileable(H, W, scales=(4, 8, 16, 32), weights=(0.38, 0.28, 0.20, 0.14), seed=412)
    noise_f = fbm_tileable(H, W, scales=(64, 128), weights=(0.6, 0.4), seed=419)
    rng = np.random.default_rng(433)

    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]

    is_tile = (v < 0.58).astype(np.float32)
    tile_base = np.array([0.66, 0.67, 0.65], dtype=np.float32)
    vault_base = np.array([0.16, 0.17, 0.185], dtype=np.float32)

    albedo = np.broadcast_to(
        is_tile[..., None] * tile_base + (1.0 - is_tile[..., None]) * vault_base,
        (H, W, 3),
    ).copy()

    # Per-panel subtle brightness & grime mottling across 8 vertical x 10 horizontal panels!
    col_idx = np.clip((u * 8.0).astype(np.int32), 0, 7)
    row_idx = np.clip((v * 10.0).astype(np.int32), 0, 9)
    panel_tone = rng.uniform(0.86, 1.06, (10, 8)).astype(np.float32)
    panel_var = panel_tone[row_idx, col_idx]
    albedo *= (1.0 - is_tile[..., None]) + is_tile[..., None] * panel_var[..., None]

    # Panel seams + darker grime bleeding subtly from vertical joints!
    panel_u = (u * 8.0) % 1.0
    panel_v = (v * 10.0) % 1.0
    seam = (((panel_u < 0.022) | (panel_v < 0.025)) * is_tile).astype(np.float32)
    joint_soot = (np.exp(-np.minimum(panel_u, 1.0 - panel_u) / 0.06) * is_tile) * 0.18
    albedo *= (1.0 - seam[..., None] * 0.52 - joint_soot[..., None])

    # Vertical water/exhaust streak staining
    streak = fbm_tileable(H, W, scales=(16, 32), weights=(0.6, 0.4), seed=455)
    # Stretch vertically by blurring/averaging small column slices
    streak_v = np.mean(streak.reshape(16, H // 16, W), axis=1)
    streak_im = np.asarray(
        Image.fromarray((streak_v * 255).astype(np.uint8)).resize((W, H), Image.Resampling.BILINEAR),
        dtype=np.float32,
    ) / 255.0

    # Concrete curb & yellow safety stripe along bottom
    curb = (v < 0.09).astype(np.float32)
    albedo = albedo * (1.0 - curb[..., None]) + np.array([0.22, 0.23, 0.24], dtype=np.float32) * curb[..., None]
    stripe = ((v >= 0.088) & (v < 0.114)).astype(np.float32)
    albedo = albedo * (1.0 - stripe[..., None]) + np.array([0.82, 0.62, 0.07], dtype=np.float32) * stripe[..., None]

    # Lower road-spray grime + subtle mottled exhaust darkening
    grime = np.exp(-v / 0.16) * 0.36 + (1.0 - noise_m) * 0.16 + (1.0 - streak_im) * 0.12
    albedo *= np.clip(1.0 - grime[..., None], 0.42, 1.0)

    # Roughness: semi-matte ceramic panels with uneven soot roughness
    roughness = is_tile * (0.42 + grime * 0.38 + joint_soot * 0.4) + (1.0 - is_tile) * (0.88 + (noise_f - 0.5) * 0.10)
    roughness = np.clip(roughness + seam * 0.45, 0.30, 0.96)

    height = noise_f * 0.30 * (1.0 - is_tile) + noise_f * 0.06 * is_tile - seam * 0.42
    normal = height_to_normal(height, strength=2.2)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "tunnel_wall_albedo.jpg"), quality=90
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "tunnel_wall_normal.png"))
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "tunnel_wall_roughness.jpg"), quality=90
    )
    print("[OK] Generated mottled Yamate Tunnel wall PBR maps")


def build_tokyo_building():
    """Organic irregular Tokyo skyscraper facade: dark mechanical floors, clustered lit offices, varied color temps."""
    H, W = 1024, 512
    rng = np.random.default_rng(777)

    cols = 14
    rows = 28
    cw = W // cols
    rh = H // rows

    albedo = np.full((H, W, 3), [0.11, 0.13, 0.17], dtype=np.float32)
    emissive = np.zeros((H, W, 3), dtype=np.float32)
    roughness = np.full((H, W), 0.52, dtype=np.float32)

    for r in range(rows):
        y0 = r * rh
        y1 = min(H, y0 + rh)
        # Architectural spandrel band
        albedo[y0:y0 + 9, :] = [0.17, 0.19, 0.23]
        roughness[y0:y0 + 9, :] = 0.48

        # Realistic dark unoccupied / mechanical floors (~28% completely dark or dim)
        if r in (0, 11, 22) or rng.random() < 0.24:
            floor_prob = 0.04
        else:
            floor_prob = rng.uniform(0.14, 0.52)

        # Floor-wide dominant tenant color temperature
        floor_temp_bias = rng.random()
        # Office cluster runs (2-5 adjacent windows lit together like real Tokyo office suites!)
        c = 0
        while c < cols:
            run_len = int(rng.integers(1, 5))
            cluster_lit = rng.random() < floor_prob
            # Choose color temp for this office suite: incandescent amber, neutral white, or cool blue-white
            t_pick = (floor_temp_bias * 0.55 + rng.random() * 0.45)
            if t_pick < 0.34:
                suite_col = np.array([1.0, 0.74, 0.44], dtype=np.float32)   # warm 2800K lounge/hotel
            elif t_pick < 0.74:
                suite_col = np.array([0.96, 0.95, 0.88], dtype=np.float32)  # neutral 4300K fluorescent
            else:
                suite_col = np.array([0.74, 0.88, 1.0], dtype=np.float32)   # cool 6500K LED office
            suite_int = rng.uniform(0.32, 0.92)

            for k in range(run_len):
                cc = c + k
                if cc >= cols:
                    break
                x0 = cc * cw
                x1 = min(W, x0 + cw)
                albedo[y0:y1, x0:x0 + 3] = [0.09, 0.10, 0.13]
                roughness[y0:y1, x0:x0 + 3] = 0.42

                wy0, wy1 = y0 + 10, y1 - 2
                wx0, wx1 = x0 + 4, x1 - 2
                if wy1 <= wy0 or wx1 <= wx0:
                    continue

                roughness[wy0:wy1, wx0:wx1] = 0.06
                tint = rng.uniform(0.05, 0.11)
                albedo[wy0:wy1, wx0:wx1] = [tint * 0.8, tint * 0.95, tint * 1.2]

                if cluster_lit and rng.random() < 0.86:
                    # Venetian blinds partial occlusion variation
                    blind_cut = rng.uniform(0.0, 0.42) if rng.random() < 0.35 else 0.0
                    h_win = wy1 - wy0
                    cut_px = int(h_win * blind_cut)
                    grad = np.linspace(1.0, 0.48, h_win, dtype=np.float32)[:, None, None]
                    win_val = suite_col * (suite_int * rng.uniform(0.82, 1.12)) * grad
                    if cut_px > 0:
                        win_val[:cut_px] *= 0.22
                    emissive[wy0:wy1, wx0:wx1] = win_val
            c += run_len

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_albedo.jpg"), quality=90
    )
    Image.fromarray((np.clip(emissive, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_emissive.jpg"), quality=90
    )
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_roughness.jpg"), quality=90
    )
    print("[OK] Generated organic irregular Tokyo building PBR maps")


def build_leather_grain():
    """Fine automotive synthetic leather pebble grain (シボ感) normal map for Alphard dashboard & wheel."""
    H, W = 512, 512
    # High-frequency isotropic micro-pebble grain
    g1 = fbm_tileable(H, W, scales=(64, 128, 256), weights=(0.45, 0.35, 0.20), seed=808)
    rng = np.random.default_rng(819)
    # Cellular pebble bump feel via thresholded fine peaks
    pebble = np.sin(g1 * np.pi * 6.0) * 0.5 + 0.5
    fine = rng.normal(0.5, 0.08, (H, W)).astype(np.float32)
    hmap = np.clip(pebble * 0.6 + g1 * 0.25 + fine * 0.15, 0.0, 1.0)
    normal = height_to_normal(hmap, strength=1.9)
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "leather_normal.png"))
    print("[OK] Generated automotive leather pebble grain normal map")


def build_concrete_barrier():
    H, W = 512, 512
    noise = fbm_tileable(H, W, scales=(4, 8, 16, 32, 64), weights=(0.35, 0.25, 0.2, 0.12, 0.08), seed=909)
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    val = 0.44 + (noise - 0.5) * 0.18 - np.exp(-v / 0.22) * 0.14
    seam = ((u * 4.0) % 1.0 < 0.015).astype(np.float32)
    val -= seam * 0.14
    albedo = np.stack([val * 1.0, val * 1.01, val * 0.99], axis=-1)
    normal = height_to_normal(noise * 0.4 - seam * 0.35, strength=1.8)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "barrier_concrete_albedo.jpg"), quality=88
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "barrier_concrete_normal.png"))
    print("[OK] Generated concrete barrier PBR maps")


if __name__ == "__main__":
    build_asphalt()
    build_tunnel_wall()
    build_tokyo_building()
    build_leather_grain()
    build_concrete_barrier()
