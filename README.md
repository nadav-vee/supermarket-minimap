# Gamified supermarket minimap

Pick a shopping list, get the shortest walk through the store, and collect the items on an RPG-style map.
Stores are plain JSON files: the code knows nothing about any particular shop.

**Play it:** https://nadav-vee.github.io/supermarket-minimap/ (updated on every push to `main`)

```bash
npm install
npm run dev       # play it
npm test          # engine tests, plus validation of every file in data/stores/
npm run build     # type-check and production build
```

## Using it in an app

```tsx
import { StoreQuest } from './components/StoreQuest';
import { stores } from './data/stores';

<StoreQuest stores={stores} />
```

`StoreQuest` is the whole feature (list builder, map and checklist). To use the map alone, pair the
`useShoppingQuest(store)` hook with `<GamifiedMinimap quest={quest} onNewList={...} />`.

The components need React 19 and nothing else. `src/data/stores.ts` uses Vite's `import.meta.glob`; in another
bundler, replace it with ordinary JSON imports. The Rubik font is loaded in `src/main.tsx` and is optional.

### Positioning

There is no indoor GPS, so the player moves by tapping the map, using the joystick or arrow keys, or pressing
"Walk to next item". Real positioning goes through the map's ref:

```tsx
const map = useRef<MinimapHandle>(null);
map.current?.snapToNode('a3-front');                              // QR code or aisle marker
map.current?.applyDeadReckoning({ distance: 0.7, heading: 90 });  // step counter, floorplan degrees
```

"Use phone sensors" is a built-in step counter and compass. It needs HTTPS and drifts over time, so shoppers
correct it with "I'm at marker". Browsers do not scan QR codes for you: connect a scanner and pass the matching
node id to `snapToNode`.

## Store schema

The full types are in [`src/types/store.ts`](src/types/store.ts). Coordinates are in grid units (metres by
default), from the top-left corner, with `y` pointing down. Headings are degrees clockwise: 0 right, 90 down,
180 left, 270 up.

```jsonc
{
  "schemaVersion": 1,
  "metadata": {
    "id": "corner-shop",
    "name": "Corner Shop",
    "floorplanDimensions": { "width": 12, "height": 10 },
    "entranceNodeId": "entrance",
    "checkoutNodeIds": ["till"],
    "currency": "ILS",
    "metersPerUnit": 1,   // optional, default 1
    "upBearing": 0        // optional: compass bearing of "up" on the plan, for phone sensors
  },
  "graph": {
    "nodes": [
      { "id": "entrance", "type": "entrance", "x": 2, "y": 9 },
      { "id": "a1-front", "type": "aisle_intersection", "x": 2, "y": 7, "aisle": "Aisle 1", "anchor": "A1" },
      { "id": "a1-1", "type": "shelf_front", "x": 2, "y": 4, "aisle": "Aisle 1", "heading": 270 },
      { "id": "till", "type": "checkout", "x": 8, "y": 8 }
    ],
    "edges": [
      { "from": "entrance", "to": "a1-front", "weight": 2 },
      { "from": "a1-front", "to": "a1-1", "weight": 3 },
      { "from": "a1-front", "to": "till", "weight": 7.3 }   // 6.08 long x 1.2 congestion
    ]
  },
  "shelves": [
    { "id": "s1", "label": "Dairy", "category": "Dairy", "x": 3, "y": 2, "width": 1, "height": 4 }
  ],
  "products": [
    {
      "id": "milk", "name": "Milk", "category": "Dairy", "price": 7.1, "imageUrl": "/milk.png",
      "nodeId": "a1-1", "side": "right",
      "alternateLocations": [],   // optional: other shelves with the same product
      "substituteIds": []         // optional: what to offer when it is sold out, best first
    }
  ]
}
```

- **`side`** is relative to someone facing the node's `heading`. Shoppers coming the other way see it flipped.
- **`weight`** is distance x congestion and must be at least the distance. Edges work in both directions.
- **`anchor`** is the text on a physical marker; nodes that have one appear in the "I'm at marker" menu.
- **`price`** may be `null` when it is unknown.

## Adding a store

1. Measure the floor and add each shelf as a rectangle in `shelves`.
2. Put nodes at the entrance, checkouts, aisle ends and in front of shelf sections. Keep shelf nodes in
   neighbouring aisles more than 1.5 units apart, which is the pick-up distance.
3. Connect nodes that people can walk between in a straight line.
4. Add products by hand, or from a video as described below.
5. Save it as `data/stores/<id>.json` and run `npm test`. The test names any edge that crosses a shelf, any
   unreachable node and any broken reference.

The store then appears in the picker. No code changes are needed. An invalid file is left out and the reasons
are logged to the browser console. The two sample stores come from `npm run generate:stores`, which is also a handy
starting point for regular grid layouts.

### Products from a walkthrough video

[`scripts/ingest_store_video.py`](scripts/ingest_store_video.py) takes a phone video, a layout with its graph and
shelves in place, and a short CSV saying when you passed which node. It extracts keyframes with ffmpeg, asks a
vision model what is on the shelves, and writes a store file with the products filled in. The top of the script explains
how to record the video. Use `--dry-run` to see how many billed requests a video needs, and review the
result: it is a template, not a finished importer.

## How routes are planned

- Shortest paths: Dijkstra for the distances between stops, A* for the live path to the next item.
- Order of stops: exact (Held-Karp) up to 15 distinct shelf spots, nearest neighbour with 2-opt above that. Both end at
  the checkout nearest the last item.
- The route is recalculated after every collect, skip, swap, recalibration or detour.
