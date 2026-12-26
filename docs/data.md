# The data

The engine looks for each file first in the story's own `data` folder, then in the shared [`data`](../data) folder, then in the folder named by the `BORDERLORE_DATA` environment variable. So a story can bring its own version of a country without touching anything else.

```
data/
  countries/  IS.json IS.bin IS.jpg ...     one country = three files
  worlds/     eu.json eu_wide.jpg .bin, eu_fine.jpg .bin
  flags/      IS.jpg ...                    for flags on poles
  common/     fonts, digits, enamel, rust, noise, clouds, the cloth
```

This repository contains Iceland, Norway, Great Britain, France and Italy, and one map, `eu`. It is centred on Germany and goes from the equator to the North Pole and from the east of Canada to the west of China, finer between Iceland and Egypt.

All numbers are little-endian. One unit is 1,000 km, `x` goes east and `y` north. "Half" means a 16-bit float.

## A country

A country lives in its own flat coordinates, centred on `lat`, `lon` and scaled so that its area is 1. `size` brings it back to its real size on the map.

### `XX.json`

| Field | What it is |
| --- | --- |
| `code`, `name` | |
| `lat`, `lon` | Where its centre is on the Earth |
| `size` | Square root of the area, in thousands of kilometres |
| `area_km2` | The area it was drawn with |
| `box` | `[x0, y0, x1, y1]`, the box around it |
| `rect` | The rectangle covered by the picture and by the relief |
| `nv`, `nt`, `na`, `nb` | How many vertices, triangles, trees and points of the border |
| `t16` | `true` when triangles fit in 16-bit numbers |
| `chunks` | `{ name: [first byte, length] }` for each part of `XX.bin` |
| `rings` | The loops of the border: `[first point, number of points, length]`. The mainland, then islands and lakes |
| `rw`, `rh` | Size of the relief |
| `q0`, `q1` | The range that vertex coordinates are packed into |
| `face` | `[x, y, eye radius, half the distance between the eyes, half the width of the mouth]` |
| `eyeScale`, `lid`, `browType`, `browSize`, `lipSize` | The character |
| `irisColor`, `browColor`, `lidColor`, `lipColor`, `rimColor` | Its colours, linear, from 0 to 1. The iris has two, inner and outer |
| `green` | How much of it is covered in plants, 0 to 1. Decides how many trees there are |

Optional: `treeRadius`, `faceless` (a piece of land without a face), and for pieces cut out of a country `home: [x, y]`, `world` and `zoom`, their place on one map.

### `XX.bin`

| Part | For each element |
| --- | --- |
| `vertices` | 8 bytes: `x`, `y` as 16-bit integers between `q0` and `q1`; a half with the distance from the border; the direction of the nearest border as two signed bytes, ÷ 127 |
| `triangles` | Three indices |
| `border` | Five floats: `x`, `y`, outward normal `x`, `y`, length travelled along the loop |
| `trees` | 10 bytes: `x`, `y` packed like the vertices; a half with the distance from the border; three random bytes; one unused |
| `relief` | `rw` × `rh` halves, from the top row down: the height of the ground, 0 to 1 |

### `XX.jpg`

The flag painted over the satellite picture, covering `rect`. A second flag for the same land goes in `XX_2.jpg`. The story asks for it with `countries: { XX: { skins: [2] } }`, and `tornOff` then flips from one to the other.

## A map

`NAME.json`:

```json
{
  "center": [50, 11],
  "wide": { "rect": [-6.4, -5.6, 6.4, 5.6], "w": 2048, "h": 1792 },
  "fine": { "rect": [-2.2, -2.2, 2.2, 2.2], "w": 2048, "h": 2048 }
}
```

`center` is a latitude and a longitude. The two rectangles are in map units around it: a wide one, and a finer one in the middle where the camera spends its time. Points are placed with Lambert's azimuthal equal-area projection, so `x` and `y` here are not longitude and latitude. Optional: `zoom`, for maps that enlarge very small countries, and `shelf`, how far from the shore the sea gets deep (0.42). `w` and `h` are the size of the `.bin` files; the pictures can be larger.

For each rectangle, from the top row down:

- `NAME_wide.jpg`, `NAME_fine.jpg`: the colour from the satellite, with the sea floor already painted under the water;
- `NAME_wide.bin`, `NAME_fine.bin`: two halves for each point, the height of the ground and the distance from the coast. The distance is positive at sea and negative on land, and stops at 0.6 either way.

## Making your own

Any country can be made from open data. BorderLore's come from:

- outlines: [Natural Earth](https://www.naturalearthdata.com), 1:10m;
- heights: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/);
- colour: the cloudless Sentinel-2 mosaic of [ESA WorldCover](https://esa-worldcover.org/en) 2021.

The order of the work is: project the outline around the centre of the country, scale it to area 1, fill it with small triangles that get finer near the border, sample heights and colours over `rect`, paint the flag, scatter the trees, then choose a place for the face where the land is wide enough. The programs that did this for BorderLore are not in the repository.
