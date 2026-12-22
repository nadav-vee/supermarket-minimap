/** All positions are metres from the map's top-left corner; y grows downwards. */
export interface Point {
  x: number;
  y: number;
}

/** Degrees clockwise on the map, 0 = towards +x (right). */
export type Heading = number;

/** Where a product sits inside its stall, as seen by someone facing the stall from the street. */
export type Placement =
  /** `along`: metres inwards from the door, or from the left corner for the back wall. `level` counts from the floor. */
  | { type: 'shelf'; side: 'right' | 'left' | 'back'; along: number; level: 1 | 2 | 3 | 4 }
  /** An open crate at the front. `across`: -1 (left end) to 1 (right end). */
  | { type: 'crate'; across: number }
  /** Handed over by the seller. */
  | { type: 'counter' };

export interface Offer {
  productId: string;
  /** Shekels per product unit (per kg when the unit is "kg"). */
  price: number;
  /** True until someone confirms the price at the stall. */
  estimated?: boolean;
  placement: Placement;
}

export interface StallLook {
  /** One line telling a shopper what to look for. */
  text?: string;
  signColor: string;
  signTextColor: string;
  goodsColors: string[];
  /** A photo of the front, as a data URL or address. */
  photo?: string;
  /** Where the description and colours came from. */
  source?: string;
}

export interface Stall {
  id: string;
  name: string;
  /** `stall`: open to the street. `shop`: you walk in. */
  kind: 'stall' | 'shop';
  category: string;
  streetId: string;
  /** Middle of the front edge. */
  x: number;
  y: number;
  /** Direction from the stall out to the street. */
  facing: Heading;
  width: number;
  depth: number;
  /** `estimate` means the street is right but the spot along it is a guess. */
  position: 'surveyed' | 'osm' | 'estimate';
  look: StallLook;
  offers: Offer[];
}

export interface Street {
  id: string;
  name: string;
  width: number;
  points: Point[];
  covered?: boolean;
  /** 1 = empty; 1.5 = walking takes half as long again. */
  crowd?: number;
}

export interface Product {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  emoji: string;
  /** "kg", or the name of one piece: "צרור", "בקבוק"... */
  unit: string;
  /** Used when the shopper gives no quantity. */
  defaultAmount: number;
  /** Average weight of one piece, for products sold by weight. */
  gramsEach?: number;
  /** Pieces in one unit, e.g. 12 eggs in a tray. */
  packSize?: number;
}

export interface MarketEntrance extends Point {
  id: string;
  name: string;
}

export interface Market {
  schemaVersion: 2;
  metadata: {
    id: string;
    name: string;
    city?: string;
    width: number;
    height: number;
    /** Compass bearing that points up on the map. */
    upBearing: number;
    /** Ties one map position to the globe so GPS can be used. */
    geo?: { lat: number; lon: number; x: number; y: number };
    notes?: string[];
    attribution?: string[];
  };
  streets: Street[];
  entrances: MarketEntrance[];
  stalls: Stall[];
  products: Product[];
  /** Outlines drawn behind the stalls. */
  buildings?: [number, number][][];
}
