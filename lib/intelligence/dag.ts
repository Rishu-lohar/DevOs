/**
 * Intelligence Engine — DAG (Directed Acyclic Graph) utilities
 * Pure TypeScript. No DB/HTTP/UI imports.
 *
 * Convention: edge means "taskId DEPENDS ON dependsOnTaskId"
 * i.e., dependsOnTaskId must finish before taskId can start.
 */

import type { NormalizedTask } from "./types";

export interface DagNode {
  taskId: string;
  /** Tasks that must complete before this one */
  predecessors: Set<string>;
  /** Tasks that depend on this one */
  successors: Set<string>;
  /** Topological order index (0 = earliest) */
  topoIndex: number;
  /** Earliest start time in hours from project start */
  earliestStart: number;
  /** Earliest finish time */
  earliestFinish: number;
  /** Latest start time (critical path) */
  latestStart: number;
  /** Latest finish time */
  latestFinish: number;
  /** Total float = latestStart - earliestStart */
  totalFloat: number;
  /** true if on the critical path */
  onCriticalPath: boolean;
}

export interface DagResult {
  nodes: Map<string, DagNode>;
  /** Tasks in topological order */
  topologicalOrder: string[];
  /** Minimum makespan in hours (longest path) */
  makespan: number;
  error: null;
}

export interface DagError {
  error: string;
  cycleNodes?: string[];
}

/**
 * Build task DAG and compute critical path using Kahn's algorithm.
 * Uses estimated durations as edge weights.
 */
export function buildDag(
  tasks: NormalizedTask[],
  defaultEstimate = 4,
): DagResult | DagError {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  // Initialize nodes
  const nodes = new Map<string, DagNode>();
  for (const task of tasks) {
    nodes.set(task.id, {
      taskId: task.id,
      predecessors: new Set(),
      successors: new Set(),
      topoIndex: -1,
      earliestStart: 0,
      earliestFinish: 0,
      latestStart: 0,
      latestFinish: 0,
      totalFloat: 0,
      onCriticalPath: false,
    });
  }

  // Build edges (only include tasks that are in our set)
  for (const task of tasks) {
    const node = nodes.get(task.id)!;
    for (const depId of task.dependsOnIds) {
      if (!nodes.has(depId)) continue; // dependency outside task set, skip
      node.predecessors.add(depId);
      nodes.get(depId)!.successors.add(task.id);
    }
  }

  // Kahn's algorithm for topological sort + cycle detection
  const inDegree = new Map<string, number>();
  for (const [id, node] of nodes) {
    inDegree.set(id, node.predecessors.size);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id);
  }

  const topologicalOrder: string[] = [];
  let topoIndex = 0;

  while (queue.length > 0) {
    // For determinism, sort by task ID before processing
    queue.sort();
    const id = queue.shift()!;
    topologicalOrder.push(id);
    nodes.get(id)!.topoIndex = topoIndex++;

    for (const succId of nodes.get(id)!.successors) {
      const newDeg = (inDegree.get(succId) ?? 1) - 1;
      inDegree.set(succId, newDeg);
      if (newDeg === 0) queue.push(succId);
    }
  }

  // Cycle detection
  if (topologicalOrder.length < tasks.length) {
    const cycleNodes = tasks
      .map((t) => t.id)
      .filter((id) => !topologicalOrder.includes(id));
    return {
      error: `Circular dependency detected among ${cycleNodes.length} task(s). Cannot compute forecast until cycles are resolved.`,
      cycleNodes,
    };
  }

  // Forward pass: compute earliest start/finish
  for (const id of topologicalOrder) {
    const node = nodes.get(id)!;
    const task = taskMap.get(id)!;
    const duration = effectiveDuration(task, defaultEstimate);
    node.earliestStart = 0;
    for (const predId of node.predecessors) {
      const pred = nodes.get(predId)!;
      node.earliestStart = Math.max(node.earliestStart, pred.earliestFinish);
    }
    node.earliestFinish = node.earliestStart + duration;
  }

  const makespan = Math.max(
    0,
    ...Array.from(nodes.values()).map((n) => n.earliestFinish),
  );

  // Backward pass: compute latest start/finish
  for (const id of [...topologicalOrder].reverse()) {
    const node = nodes.get(id)!;
    const task = taskMap.get(id)!;
    const duration = effectiveDuration(task, defaultEstimate);
    if (node.successors.size === 0) {
      node.latestFinish = makespan;
    } else {
      node.latestFinish = Math.min(
        ...Array.from(node.successors).map(
          (succId) => nodes.get(succId)!.latestStart,
        ),
      );
    }
    node.latestStart = node.latestFinish - duration;
    node.totalFloat = node.latestStart - node.earliestStart;
    node.onCriticalPath = Math.abs(node.totalFloat) < 0.001;
  }

  return { nodes, topologicalOrder, makespan, error: null };
}

/**
 * Effective remaining duration for a task.
 * DONE tasks contribute 0. IN_PROGRESS tasks use elapsed time.
 */
export function effectiveDuration(
  task: NormalizedTask,
  defaultEstimate: number,
): number {
  if (task.status === "DONE") return 0;
  const est = task.estimate ?? defaultEstimate;
  if (task.status === "IN_PROGRESS" && task.startedAt) {
    const elapsedHours =
      (Date.now() - task.startedAt.getTime()) / (1000 * 3600);
    const remaining = Math.max(0, est - elapsedHours);
    return remaining;
  }
  return est;
}

/**
 * Get all transitive dependents of a task (tasks that depend on it, directly or indirectly).
 */
export function getTransitiveDependents(
  taskId: string,
  nodes: Map<string, DagNode>,
): Set<string> {
  const result = new Set<string>();
  const queue = [taskId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const succId of nodes.get(id)?.successors ?? []) {
      if (!result.has(succId)) {
        result.add(succId);
        queue.push(succId);
      }
    }
  }
  return result;
}

/**
 * Check if a task has all predecessors completed.
 */
export function isEligible(
  taskId: string,
  nodes: Map<string, DagNode>,
  taskMap: Map<string, NormalizedTask>,
): { eligible: boolean; blockedBy: string[] } {
  const node = nodes.get(taskId);
  if (!node) return { eligible: false, blockedBy: ["Task not found in DAG"] };
  const blockedBy: string[] = [];
  for (const predId of node.predecessors) {
    const pred = taskMap.get(predId);
    if (!pred || pred.status !== "DONE") {
      blockedBy.push(predId);
    }
  }
  return { eligible: blockedBy.length === 0, blockedBy };
}

