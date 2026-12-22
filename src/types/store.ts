/**
 * Store-agnostic floorplan schema.
 *
 * Coordinates are in grid units (metres unless `metersPerUnit` says otherwise),
 * with the origin at the top-left of the floorplan: +x is right, +y is down.
 * Headings are degrees clockwise on screen: 0 = right, 90 = down, 180 = left, 270 = up.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

export type StoreNodeType = 'entrance' | 'aisle_intersection' | 'shelf_front' | 'checkout';

export type ShelfSide = 'left' | 'right';

export interface StoreNode extends Point {
  id: string;
  type: StoreNodeType;
  /** Human-readable aisle or department, e.g. "Aisle 3" or "Bakery". Shown as the location hint. */
  aisle?: string;
  /**
   * Direction the aisle "runs". `side` on a product is relative to someone facing this way.
   * Shoppers arriving from the other end get the side flipped for them.
   */
  heading?: number;
  /** Text printed on a physical QR / aisle marker at this node. Makes it a recalibration point. */
  anchor?: string;
}

export interface StoreEdge {
  from: string;
  to: string;
  /** Euclidean distance x congestion multiplier. Must be >= the distance. Edges are two-way. */
  weight: number;
}

export interface StoreShelf extends Rect {
  id: string;
  label: string;
  category: string;
}

export interface ProductLocation {
  nodeId: string;
  side: ShelfSide;
}

export interface Product extends ProductLocation {
  id: string;
  name: string;
  category: string;
  /** `null` when the price is unknown (e.g. unreadable in an ingestion video). */
  price: number | null;
  imageUrl: string;
  /** Other shelves stocking the same product, tried when the main shelf is empty. */
  alternateLocations?: ProductLocation[];
  /** Products to offer instead, best first. */
  substituteIds?: string[];
}

export interface StoreMetadata {
  id: string;
  name: string;
  floorplanDimensions: { width: number; height: number };
  entranceNodeId: string;
  checkoutNodeIds: string[];
  /** ISO 4217 code used to format prices. */
  currency: string;
  /** Defaults to 1. */
  metersPerUnit?: number;
  /** Compass bearing (degrees) that "up" on the floorplan points to. Needed for phone sensors. Defaults to 0. */
  upBearing?: number;
}

export interface NavigationGraph {
  nodes: StoreNode[];
  edges: StoreEdge[];
}

export interface StoreLayout {
  schemaVersion: 1;
  metadata: StoreMetadata;
  graph: NavigationGraph;
  shelves: StoreShelf[];
  products: Product[];
}
