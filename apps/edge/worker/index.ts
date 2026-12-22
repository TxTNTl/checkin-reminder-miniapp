import { connect } from "./edge.js";
import type { Edge } from "./edge.js";

declare const chrome: Edge;

// MV3 listeners must be installed during module evaluation.
connect(chrome);
