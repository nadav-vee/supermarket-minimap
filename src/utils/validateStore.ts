import type { StoreLayout } from '../types/store';
import { distance, segmentCrossesRect } from './geometry';
import { buildGraph, dijkstra } from './pathfinding';

/** Returns every problem that would break navigation in this layout. Empty means it is good to use. */
export function validateStore(store: StoreLayout): string[] {
  const issues: string[] = [];
  const { metadata, graph, shelves, products } = store;
  const { width, height } = metadata.floorplanDimensions;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));

  const checkUnique = (kind: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) issues.push(`Duplicate ${kind} id "${id}"`);
      seen.add(id);
    }
  };
  checkUnique('node', graph.nodes.map((n) => n.id));
  checkUnique('shelf', shelves.map((s) => s.id));
  checkUnique('product', products.map((p) => p.id));

  for (const node of graph.nodes) {
    if (node.x < 0 || node.y < 0 || node.x > width || node.y > height) {
      issues.push(`Node "${node.id}" is outside the floorplan`);
    }
    const shelf = shelves.find(
      (s) => node.x > s.x && node.x < s.x + s.width && node.y > s.y && node.y < s.y + s.height,
    );
    if (shelf) issues.push(`Node "${node.id}" is inside shelf "${shelf.id}"`);
  }

  let edgesResolve = true;
  for (const edge of graph.edges) {
    const name = `Edge ${edge.from} -> ${edge.to}`;
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (!from || !to) {
      issues.push(`${name} refers to a node that does not exist`);
      edgesResolve = false;
      continue;
    }
    const shelf = shelves.find((s) => segmentCrossesRect(from, to, s));
    if (shelf) issues.push(`${name} passes through shelf "${shelf.id}"`);
    if (!(edge.weight >= distance(from, to) - 1e-6)) {
      issues.push(`${name} has weight ${edge.weight}, less than its length`);
    }
  }

  if (nodes.get(metadata.entranceNodeId)?.type !== 'entrance') {
    issues.push(`entranceNodeId "${metadata.entranceNodeId}" is not an entrance node`);
  }
  if (metadata.checkoutNodeIds.length === 0) issues.push('The store has no checkout');
  for (const id of metadata.checkoutNodeIds) {
    if (nodes.get(id)?.type !== 'checkout') issues.push(`Checkout "${id}" is not a checkout node`);
  }

  const productIds = new Set(products.map((p) => p.id));
  for (const product of products) {
    for (const { nodeId } of [product, ...(product.alternateLocations ?? [])]) {
      if (!nodes.has(nodeId)) issues.push(`Product "${product.id}" is at unknown node "${nodeId}"`);
    }
    for (const id of product.substituteIds ?? []) {
      if (!productIds.has(id)) issues.push(`Product "${product.id}" has unknown substitute "${id}"`);
    }
  }

  if (edgesResolve && nodes.has(metadata.entranceNodeId)) {
    const { costs } = dijkstra(buildGraph(store), metadata.entranceNodeId);
    for (const id of nodes.keys()) {
      if (!costs.has(id)) issues.push(`Node "${id}" cannot be reached from the entrance`);
    }
  }
  return issues;
}
