"""
High-Resolution Photorealistic PBR Texture Generator (NumPy + Pillow)
Generates seamless tileable PBR maps for Shuto Expressway in public/textures/:
  - asphalt_albedo.jpg, asphalt_normal.png, asphalt_roughness.jpg
  - tunnel_wall_albedo.jpg, tunnel_wall_normal.png, tunnel_wall_roughness.jpg
  - building_albedo.jpg, building_emissive.jpg, building_roughness.jpg
  - barrier_concrete_albedo.jpg, barrier_concrete_normal.png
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
        # Tileable bilinear upscale via PIL
        im = Image.fromarray((grid * 255).astype(np.uint8)).resize((w, h), Image.Resampling.BICUBIC)
        acc += (np.asarray(im, dtype=np.float32) / 255.0) * wt
    # Add fine high-frequency grain
    acc += rng.normal(0.0, 0.035, (h, w)).astype(np.float32)
    acc = np.clip(acc, 0.0, 1.0)
    return acc


def height_to_normal(height_map, strength=2.2):
    """Sobel-style seamless normal map from scalar height field [0..1]."""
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
    """Japanese Shuto Expressway porous drainage asphalt (3-lane UV width, 16m repeat along V)."""
    H, W = 1024, 1024
    noise_macro = fbm_tileable(H, W, scales=(4, 8, 16, 32), weights=(0.45, 0.25, 0.18, 0.12), seed=101)
    noise_micro = fbm_tileable(H, W, scales=(64, 128, 256), weights=(0.45, 0.35, 0.20), seed=202)
    rng = np.random.default_rng(303)
    sparkle = rng.random((H, W), dtype=np.float32)

    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]

    # Base dark grey-charcoal Japanese drainage asphalt
    base = 0.115 + noise_macro * 0.048 + noise_micro * 0.042

    # Tire wear tracks in 3 lanes (centers at u=0.20, 0.50, 0.80, dual wheel tracks +-0.055)
    wear = np.zeros((1, W), dtype=np.float32)
    for lc in (0.20, 0.50, 0.80):
        for off in (-0.052, 0.052):
            wear += np.exp(-((u - (lc + off)) / 0.028) ** 2)
    wear = np.clip(wear, 0.0, 1.0)

    # Darken slightly in tire tracks (rubber deposits), but make them smoother/glossier!
    albedo_val = base - wear * 0.022
    albedo = np.stack([
        albedo_val * 0.98,
        albedo_val * 1.00,
        albedo_val * 1.04,
    ], axis=-1)

    # Subtle mineral aggregate flecks
    fleck_mask = (sparkle > 0.965).astype(np.float32) * 0.075
    albedo += fleck_mask[..., None]

    # Roughness: porous asphalt is fairly rough (~0.72), tire tracks polished (~0.42) so headlights & tunnel lights streak realistically!
    roughness = 0.72 - wear * 0.28 + (noise_macro - 0.5) * 0.14 + (noise_micro - 0.5) * 0.08
    roughness = np.clip(roughness, 0.28, 0.92)

    # --- Japanese Expressway Lane Markings ---
    # Solid white edge lines at u = 0.065 and u = 0.935
    edge_line = ((np.abs(u - 0.065) < 0.0085) | (np.abs(u - 0.935) < 0.0085)).astype(np.float32)
    # Dashed white lane dividers at u = 0.35 and u = 0.65 (Japanese standard: 8m dash, 12m gap -> ~42% duty)
    dash_v = ((v % 0.5) < 0.21).astype(np.float32)
    lane_div = (((np.abs(u - 0.35) < 0.0075) | (np.abs(u - 0.65) < 0.0075)) * dash_v).astype(np.float32)

    # Slight weathered scuffing on paint
    paint_mask = np.clip((edge_line + lane_div) * (0.86 + noise_micro * 0.18), 0.0, 1.0)
    paint_color = np.array([0.88, 0.89, 0.86], dtype=np.float32)
    albedo = albedo * (1.0 - paint_mask[..., None]) + paint_color * paint_mask[..., None]
    roughness = roughness * (1.0 - paint_mask) + 0.38 * paint_mask

    # Subtle steel expansion joint strip near v=0.02 (repeats every 16m, giving real viaduct feel)
    joint_mask = (np.abs(v - 0.02) < 0.0055).astype(np.float32)
    albedo = albedo * (1.0 - joint_mask[..., None]) + np.array([0.22, 0.23, 0.25], dtype=np.float32) * joint_mask[..., None]
    roughness = roughness * (1.0 - joint_mask) + 0.32 * joint_mask

    # Height for normal map
    height = noise_micro * 0.65 + noise_macro * 0.25 + paint_mask * 0.08 - joint_mask * 0.25
    normal = height_to_normal(height, strength=3.4)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "asphalt_albedo.jpg"), quality=92
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "asphalt_normal.png"))
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "asphalt_roughness.jpg"), quality=90
    )
    print("[OK] Generated asphalt PBR maps")


def build_tunnel_wall():
    """Yamate Tunnel interior wall: lower white ceramic acoustic tiles + exhaust grime + dark concrete upper vault."""
    H, W = 1024, 1024
    noise = fbm_tileable(H, W, scales=(4, 8, 16, 32, 64), weights=(0.35, 0.25, 0.18, 0.12, 0.10), seed=404)

    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]
    # v=0 is bottom (road deck), v=1 is top (ceiling)
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]

    # Lower 58% = iconic Yamate Tunnel off-white ceramic wall panels; upper 42% = dark sprayed concrete vault
    is_tile = (v < 0.58).astype(np.float32)
    tile_base = np.array([0.74, 0.75, 0.73], dtype=np.float32)
    vault_base = np.array([0.21, 0.22, 0.23], dtype=np.float32)

    albedo = np.broadcast_to(
        is_tile[..., None] * tile_base + (1.0 - is_tile[..., None]) * vault_base,
        (H, W, 3),
    ).copy()

    # Tile panel grid seams on lower section
    panel_u = ((u * 8.0) % 1.0)
    panel_v = ((v * 10.0) % 1.0)
    seam = (((panel_u < 0.022) | (panel_v < 0.025)) * is_tile).astype(np.float32)
    albedo *= (1.0 - seam[..., None] * 0.45)

    # Dark concrete curb & yellow safety stripe along very bottom (v < 0.10)
    curb = (v < 0.09).astype(np.float32)
    albedo = albedo * (1.0 - curb[..., None]) + np.array([0.28, 0.29, 0.30], dtype=np.float32) * curb[..., None]
    stripe = ((v >= 0.088) & (v < 0.115)).astype(np.float32)
    albedo = albedo * (1.0 - stripe[..., None]) + np.array([0.82, 0.64, 0.08], dtype=np.float32) * stripe[..., None]

    # Exhaust grime & moisture streaks near bottom + along top seam
    grime = np.exp(-v / 0.18) * 0.32 + (1.0 - noise) * 0.14
    albedo *= np.clip(1.0 - grime[..., None], 0.45, 1.0)

    # Roughness: semi-gloss ceramic panels (0.34) reflect headlights & brake lights! Concrete upper rough (0.86)
    roughness = is_tile * (0.34 + grime * 0.35) + (1.0 - is_tile) * (0.84 + (noise - 0.5) * 0.12)
    roughness = np.clip(roughness + seam * 0.4, 0.25, 0.95)

    height = noise * 0.35 * (1.0 - is_tile) + noise * 0.08 * is_tile - seam * 0.45
    normal = height_to_normal(height, strength=2.6)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "tunnel_wall_albedo.jpg"), quality=90
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "tunnel_wall_normal.png"))
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "tunnel_wall_roughness.jpg"), quality=90
    )
    print("[OK] Generated tunnel wall PBR maps")


def build_tokyo_building():
    """Photorealistic Tokyo office & Shibuya skyscraper glass curtain-wall facade."""
    H, W = 1024, 512
    rng = np.random.default_rng(707)

    cols = 12
    rows = 24
    cw = W // cols
    rh = H // rows

    albedo = np.full((H, W, 3), [0.16, 0.18, 0.22], dtype=np.float32)
    emissive = np.zeros((H, W, 3), dtype=np.float32)
    roughness = np.full((H, W), 0.55, dtype=np.float32)

    for r in range(rows):
        floor_lit_prob = 0.25 + 0.45 * rng.random()
        y0 = r * rh
        y1 = min(H, y0 + rh)
        # Spandrel concrete/aluminum horizontal band
        albedo[y0:y0 + 10, :] = [0.24, 0.26, 0.29]
        roughness[y0:y0 + 10, :] = 0.48

        for c in range(cols):
            x0 = c * cw
            x1 = min(W, x0 + cw)
            # Mullion frame
            albedo[y0:y1, x0:x0 + 4] = [0.14, 0.15, 0.18]
            roughness[y0:y1, x0:x0 + 4] = 0.42

            # Glass pane interior
            wy0, wy1 = y0 + 11, y1 - 3
            wx0, wx1 = x0 + 5, x1 - 3
            if wy1 <= wy0 or wx1 <= wx0:
                continue

            roughness[wy0:wy1, wx0:wx1] = 0.08
            tint = rng.uniform(0.08, 0.16)
            albedo[wy0:wy1, wx0:wx1] = [tint * 0.8, tint * 0.95, tint * 1.15]

            if rng.random() < floor_lit_prob:
                # Japanese office lighting: crisp cool fluorescent white or warm lounge amber
                temp = rng.random()
                if temp < 0.62:
                    col = np.array([0.92, 0.95, 1.0], dtype=np.float32)
                elif temp < 0.90:
                    col = np.array([1.0, 0.84, 0.58], dtype=np.float32)
                else:
                    col = np.array([0.65, 0.85, 1.0], dtype=np.float32)
                intensity = rng.uniform(0.45, 1.0)
                # Subtle ceiling-to-floor interior light gradient + blinds variation
                grad = np.linspace(1.0, 0.55, wy1 - wy0, dtype=np.float32)[:, None, None]
                emissive[wy0:wy1, wx0:wx1] = col * intensity * grad

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_albedo.jpg"), quality=90
    )
    Image.fromarray((np.clip(emissive, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_emissive.jpg"), quality=90
    )
    Image.fromarray((np.clip(roughness, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "building_roughness.jpg"), quality=90
    )
    print("[OK] Generated Tokyo building PBR maps")


def build_concrete_barrier():
    """Weathered Japanese viaduct concrete barrier texture."""
    H, W = 512, 512
    noise = fbm_tileable(H, W, scales=(4, 8, 16, 32, 64), weights=(0.35, 0.25, 0.2, 0.12, 0.08), seed=909)
    v = np.linspace(1.0, 0.0, H, dtype=np.float32)[:, None]
    u = np.linspace(0.0, 1.0, W, dtype=np.float32)[None, :]

    val = 0.52 + (noise - 0.5) * 0.20 - np.exp(-v / 0.22) * 0.14
    # Vertical formwork seams
    seam = ((u * 4.0) % 1.0 < 0.015).astype(np.float32)
    val -= seam * 0.14
    albedo = np.stack([val * 1.0, val * 1.01, val * 0.99], axis=-1)
    normal = height_to_normal(noise * 0.5 - seam * 0.4, strength=2.4)

    Image.fromarray((np.clip(albedo, 0, 1) * 255).astype(np.uint8)).save(
        os.path.join(TEX_DIR, "barrier_concrete_albedo.jpg"), quality=88
    )
    Image.fromarray(normal).save(os.path.join(TEX_DIR, "barrier_concrete_normal.png"))
    print("[OK] Generated concrete barrier PBR maps")


if __name__ == "__main__":
    build_asphalt()
    build_tunnel_wall()
    build_tokyo_building()
    build_concrete_barrier()
