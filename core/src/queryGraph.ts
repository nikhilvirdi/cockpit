import type { EdgeKind, EdgeResolution } from './types';

export interface QueryEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  resolution: EdgeResolution;
}

export interface QueryGraph<Edge extends QueryEdge> {
  byId: ReadonlyMap<string, unknown>;
  outgoing: ReadonlyMap<string, readonly Edge[]>;
  incoming: ReadonlyMap<string, readonly Edge[]>;
}
