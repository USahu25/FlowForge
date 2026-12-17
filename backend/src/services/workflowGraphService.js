const GraphValidationError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "GraphValidationError";
  }
};

async function validatePublishableWorkflow(workflow) {
  if (!workflow || typeof workflow.validate !== "function") {
    throw new GraphValidationError(
      "Workflow validation requires a Mongoose Workflow document"
    );
  }

  try {
    await workflow.validate();
  } catch (error) {
    const firstValidationError =
      error && error.errors
        ? Object.values(error.errors)[0]
        : null;

    throw new GraphValidationError(
      firstValidationError?.message ||
      "The workflow contains invalid field or node configuration"
    );
  }

  const nodes = Array.isArray(workflow.nodes)
    ? workflow.nodes
    : [];

  const edges = Array.isArray(workflow.edges)
    ? workflow.edges
    : [];

  const nodeIds = nodes.map((node) => String(node.id));
  const uniqueNodeIds = new Set(nodeIds);

  if (uniqueNodeIds.size !== nodeIds.length) {
    throw new GraphValidationError(
      "Node IDs must be unique. Remove duplicate node IDs."
    );
  }

  const edgeIds = edges
    .map((edge) => edge.id)
    .filter((id) => id !== undefined && id !== null);

  const uniqueEdgeIds = new Set(edgeIds.map((id) => String(id)));

  if (uniqueEdgeIds.size !== edgeIds.length) {
    throw new GraphValidationError(
      "Edge IDs must be unique. Remove duplicate edge IDs."
    );
  }

  const startNodes = nodes.filter((node) => node.type === "start");
  const endNodes = nodes.filter((node) => node.type === "end");
  const startNodeIds = new Set(startNodes.map((node) => String(node.id)));
  const endNodeIds = new Set(endNodes.map((node) => String(node.id)));

  if (startNodes.length !== 1) {
    throw new GraphValidationError(
      "A publishable workflow must contain exactly one Start node."
    );
  }

  if (endNodes.length === 0) {
    throw new GraphValidationError(
      "A publishable workflow must contain at least one End node."
    );
  }

  const knownNodeIds = new Set(nodeIds);

  for (const edge of edges) {
    const edgeLabel = edge.id ? ` "${edge.id}"` : "";
    const source = String(edge.source);
    const target = String(edge.target);

    if (!knownNodeIds.has(source)) {
      throw new GraphValidationError(
        `Edge${edgeLabel} references unknown source node "${edge.source}".`
      );
    }

    if (!knownNodeIds.has(target)) {
      throw new GraphValidationError(
        `Edge${edgeLabel} references unknown target node "${edge.target}".`
      );
    }

    if (source === target) {
      throw new GraphValidationError(
        `Edge${edgeLabel} cannot connect node "${source}" to itself.`
      );
    }

    if (startNodeIds.has(target)) {
      throw new GraphValidationError(
        `Edge${edgeLabel} cannot target a Start node ("${target}").`
      );
    }

    if (endNodeIds.has(source)) {
      throw new GraphValidationError(
        `Edge${edgeLabel} cannot originate from an End node ("${source}").`
      );
    }
  }

  const startId = String(startNodes[0].id);
  const startOutgoingEdges = edges.filter(
    (edge) => String(edge.source) === startId
  );

  if (startOutgoingEdges.length !== 1) {
    throw new GraphValidationError(
      `Start node "${startId}" must have exactly one outgoing edge.`
    );
  }

  for (const node of nodes) {
    if (node.type === "condition") {
      const outgoing = edges.filter(
        (edge) => String(edge.source) === String(node.id)
      );

      const trueBranches = outgoing.filter((edge) => edge.branch === true);
      const falseBranches = outgoing.filter((edge) => edge.branch === false);

      if (
        outgoing.length !== 2 ||
        trueBranches.length !== 1 ||
        falseBranches.length !== 1
      ) {
        throw new GraphValidationError(
          `Condition node "${node.id}" must have exactly two outgoing edges: one with branch=true and one with branch=false.`
        );
      }

      if (!node.config || !node.config.rules || node.config.rules.length < 1) {
        throw new GraphValidationError(
          `Condition node "${node.id}" must contain at least one condition rule.`
        );
      }
    }

    if (node.type === "task" || node.type === "approval") {
      const outgoing = edges.filter(
        (edge) => String(edge.source) === String(node.id)
      );

      const nodeLabel =
        node.type === "task" ? "Task" : "Approval";

      if (outgoing.length !== 1) {
        throw new GraphValidationError(
          `${nodeLabel} node "${node.id}" must have exactly one outgoing edge.`
        );
      }

      if (outgoing[0].branch !== undefined) {
        throw new GraphValidationError(
          `${nodeLabel} node "${node.id}" outgoing edge must be a normal edge without a branch value.`
        );
      }
    }

    if (node.type === "approval") {
      if (
        !node.config ||
        !Array.isArray(node.config.approvers) ||
        node.config.approvers.length < 1
      ) {
        throw new GraphValidationError(
          `Approval node "${node.id}" must have at least one approver.`
        );
      }
    }
  }

  const outgoing = new Map();
  const incoming = new Map();

  for (const nodeId of nodeIds) {
    outgoing.set(nodeId, []);
    incoming.set(nodeId, []);
  }

  for (const edge of edges) {
    const source = String(edge.source);
    const target = String(edge.target);

    outgoing.get(source).push(target);
    incoming.get(target).push(source);
  }

  const reachableFromStart = new Set();
  const stack = [startId];

  while (stack.length > 0) {
    const nodeId = stack.pop();

    if (reachableFromStart.has(nodeId)) {
      continue;
    }

    reachableFromStart.add(nodeId);

    for (const target of outgoing.get(nodeId) || []) {
      if (!reachableFromStart.has(target)) {
        stack.push(target);
      }
    }
  }

  const unreachableNodes = nodes.filter(
    (node) => !reachableFromStart.has(String(node.id))
  );

  if (unreachableNodes.length > 0) {
    throw new GraphValidationError(
      `These nodes are unreachable from the Start node: ${unreachableNodes
        .map((node) => `"${node.id}"`)
        .join(", ")}. Connect them to the workflow or remove them.`
    );
  }

  const reachableToEnd = new Set();
  const endIds = new Set(endNodes.map((node) => String(node.id)));
  const reverseStack = [...endIds];

  while (reverseStack.length > 0) {
    const nodeId = reverseStack.pop();

    if (reachableToEnd.has(nodeId)) {
      continue;
    }

    reachableToEnd.add(nodeId);

    for (const source of incoming.get(nodeId) || []) {
      if (!reachableToEnd.has(source)) {
        reverseStack.push(source);
      }
    }
  }

  const terminalUnreachableNodes = nodes.filter(
    (node) => !reachableToEnd.has(String(node.id))
  );

  if (terminalUnreachableNodes.length > 0) {
    throw new GraphValidationError(
      `These nodes cannot reach an End node: ${terminalUnreachableNodes
        .map((node) => `"${node.id}"`)
        .join(", ")}. Add a path to an End node or remove the unreachable branch.`
    );
  }

  const visitState = new Map(
    nodeIds.map((nodeId) => [nodeId, "unvisited"])
  );

  let cycleNodes = null;

  function visit(nodeId, path) {
    visitState.set(nodeId, "visiting");

    const currentPath = [...path, nodeId];

 for (const target of outgoing.get(nodeId) || []) {
      if (visitState.get(target) === "visiting") {
        const cycleStart = currentPath.indexOf(target);
        const cyclePath =
          cycleStart >= 0
            ? [...currentPath.slice(cycleStart), target]
            : [target, target];

        cycleNodes = cyclePath;
        return true;
      }

      if (visitState.get(target) === "unvisited") {
        if (visit(target, currentPath)) {
          return true;
        }
      }
    }

    visitState.set(nodeId, "visited");
    return false;
  }

  for (const nodeId of nodeIds) {
    if (
      visitState.get(nodeId) === "unvisited" &&
      visit(nodeId, [])
    ) {
      break;
    }
  }

  if (cycleNodes) {
    throw new GraphValidationError(
      `The workflow contains a cycle: ${cycleNodes
        .map((nodeId) => `"${nodeId}"`)
        .join(" -> ")}. Remove the cycle before publishing.`
    );
  }

  return {
    valid: true,
    message: "Workflow graph is valid and ready to publish"
  };
}

exports.validatePublishableWorkflow = validatePublishableWorkflow;
exports.GraphValidationError = GraphValidationError;
