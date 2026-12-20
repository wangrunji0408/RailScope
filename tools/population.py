"""Convert GHS-POP 2020 WGS84 30 arc-sec counts to indexed Web Mercator density tiles.
Usage: python3 tools/population.py GHS_POP_E2020_GLOBE_R2023A_4326_30ss_V1_0.tif
"""
import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

output = Path('public/data/population')
output.mkdir(exist_ok=True)
# 32 tiles span 43,200 samples, the native longitude resolution.
size = 1350
world = 32 * size
palette = {
    i: tuple(int(c) for c in rgba)
    for i, rgba in enumerate(np.column_stack([
        np.interp(np.arange(16), [0, 4, 8, 12, 15], channel)
        for channel in ([255,255,255,230,143], [228,199,136,61,22],
                        [118,75,38,43,72], [0,55,106,152,195])
    ]))
}
tiles = []

def save(z, x, y, values):
    if not values.any():
        return
    key = f'{z}-{x}-{y}'
    tiles.append(key)
    with rasterio.open(output / (key + '.png'), 'w', driver='PNG', width=size,
                       height=size, count=1, dtype='uint8', nbits=4, zlevel=6) as dst:
        dst.write(values, 1)
        dst.write_colormap(1, palette)

# Coarser levels are area averages of the fine density color indices.
overview = np.zeros((world // 5, world // 5), np.uint8)
with rasterio.open(sys.argv[1]) as src:
    x0 = round((-180 - src.transform.c) / src.transform.a)
    for y in range(32):
        v = (np.arange(size) + 0.5 + y * size) / world
        lat = np.arctan(np.sinh(np.pi * (1 - 2 * v)))
        rows = np.floor((np.degrees(lat) - src.transform.f) / src.transform.e).astype(int)
        area = (np.pi * 6371 / 21600) ** 2 * np.cos(lat)
        for x in range(32):
            data = src.read(1, window=Window(x0 + x * size, rows[0], size, rows[-1]-rows[0]+1))
            if data.max() <= 0:
                continue
            density = np.maximum(data[rows - rows[0]], 0) / area[:, None]
            values = np.clip(np.rint(1.48 * np.log1p(density)), 0, 15).astype('uint8')
            save(5, x, y, values)
            i, j = y * 270, x * 270
            overview[i:i+270,j:j+270] = np.rint(values.reshape(270,5,270,5).mean(axis=(1,3)))
        print(y, len(tiles), flush=True)

for z in (3, 1):
    n = 2 ** z
    # Resample the overview in Mercator pixels at each lower level.
    from rasterio.warp import reproject, Resampling
    from rasterio.transform import from_bounds
    grid = np.empty((size*n, size*n), np.uint8)
    reproject(overview, grid, src_transform=from_bounds(0,0,1,1,*overview.shape),
              dst_transform=from_bounds(0,0,1,1,*grid.shape),
              src_crs='EPSG:3857',dst_crs='EPSG:3857',resampling=Resampling.bilinear)
    for y in range(n):
        for x in range(n):
            save(z,x,y,grid[y*size:(y+1)*size,x*size:(x+1)*size])
(output / 'index.json').write_text(json.dumps(tiles))
