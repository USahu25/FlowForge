const mongoose = require("mongoose");
const Workflow = require("../models/Workflow");
const {
  validatePublishableWorkflow,
  GraphValidationError
} = require("../services/workflowGraphService");

const ALLOWED_CREATE_FIELDS = new Set([
  "name",
  "description",
  "nodes",
  "edges"
]);

const ALLOWED_UPDATE_FIELDS = new Set([
  "name",
  "description",
  "nodes",
  "edges"
]);

const isRequestBodyObject = (body) =>
  body !== null &&
  typeof body === "object" &&
  !Array.isArray(body);

const rejectUnexpectedFields = (body, allowedFields) => {
  if (!isRequestBodyObject(body)) {
    return null;
  }

  const unexpectedFields = Object.keys(body).filter(
    (field) => !allowedFields.has(field)
  );

  if (unexpectedFields.length > 0) {
    return `Unexpected or protected fields: ${unexpectedFields.join(", ")}`;
  }

  return null;
};

const isValidObjectId = (id) =>
  typeof id === "string" && mongoose.isValidObjectId(id);

const parsePagination = (query) => {
  const rawPage = query.page === undefined ? "1" : String(query.page);
  const rawLimit = query.limit === undefined ? "10" : String(query.limit);

  if (!/^\d+$/.test(rawPage) || !/^\d+$/.test(rawLimit)) {
    return null;
  }

  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return null;
  }

  return { page, limit };
};

const formatWorkflowError = (error) => {
  if (
    error?.name === "StrictModeError" ||
    error?.constructor?.name === "StrictModeError"
  ) {
    return {
      statusCode: 400,
      message: "Workflow contains unknown or protected fields"
    };
  }

  if (error instanceof mongoose.Error.ValidationError) {
    const message =
      Object.values(error.errors)[0]?.message ||
      "Workflow validation failed";

    return {
      statusCode: 400,
      message
    };
  }

  if (error instanceof GraphValidationError) {
    return {
      statusCode: 400,
      message: error.message
    };
  }

  return null;
};

const findOwnedWorkflow = (id, ownerId) =>
  Workflow.findOne({
    _id: id,
    owner: ownerId
  });

exports.createWorkflow = async (req, res, next) => {
  try {
    if (!isRequestBodyObject(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Request body must be a non-null JSON object"
      });
    }

    const unexpectedFieldsError = rejectUnexpectedFields(
      req.body,
      ALLOWED_CREATE_FIELDS
    );

    if (unexpectedFieldsError) {
      return res.status(400).json({
        success: false,
        message: unexpectedFieldsError
      });
    }

    if (
      typeof req.body.name !== "string" ||
      req.body.name.trim().length === 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Name must be a non-empty string"
      });
    }

    const workflow = await Workflow.create({
      name: req.body.name,
      description: req.body.description,
      nodes: req.body.nodes,
      edges: req.body.edges,
      owner: req.user._id,
      status: "draft",
      version: 1
    });

    return res.status(201).json({
      success: true,
      message: "Workflow created",
      workflow
    });
  } catch (error) {
    const formattedError = formatWorkflowError(error);

    if (formattedError) {
      return res.status(formattedError.statusCode).json({
        success: false,
        message: formattedError.message
      });
    }

    return next(error);
  }
};

exports.listWorkflows = async (req, res, next) => {
  try {
    const pagination = parsePagination(req.query);

    if (!pagination) {
      return res.status(400).json({
        success: false,
        message:
          "Page must be a positive integer and limit must be between 1 and 100"
      });
    }

    const { page, limit } = pagination;
    const skip = (page - 1) * limit;
    const filter = { owner: req.user._id };

    const [workflows, total] = await Promise.all([
      Workflow.find(filter)
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      Workflow.countDocuments(filter)
    ]);

    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
      workflows
    });
  } catch (error) {
    return next(error);
  }
};

exports.getWorkflow = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid workflow ID"
      });
    }

    const workflow = await findOwnedWorkflow(
      req.params.id,
      req.user._id
    );

    if (!workflow) {
      return res.status(404).json({
        success: false,
        message: "Workflow not found"
      });
    }

    return res.status(200).json({
      success: true,
      workflow
    });
  } catch (error) {
    return next(error);
  }
};

exports.updateWorkflow = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid workflow ID"
      });
    }

    if (!isRequestBodyObject(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Request body must be a non-null JSON object"
      });
    }

    const unexpectedFieldsError = rejectUnexpectedFields(
      req.body,
      ALLOWED_UPDATE_FIELDS
    );

    if (unexpectedFieldsError) {
      return res.status(400).json({
        success: false,
        message: unexpectedFieldsError
      });
    }

    const editableFields = ["name", "description", "nodes", "edges"];
    const suppliedEditableFields = editableFields.filter((field) =>
      Object.prototype.hasOwnProperty.call(req.body, field)
    );

    if (suppliedEditableFields.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Request must contain at least one editable field"
      });
    }

    const workflow = await findOwnedWorkflow(
      req.params.id,
      req.user._id
    );

    if (!workflow) {
      return res.status(404).json({
        success: false,
        message: "Workflow not found"
      });
    }

    if (workflow.status === "published") {
      return res.status(409).json({
        success: false,
        message: "Published workflows cannot be modified"
      });
    }

    if (
      req.body.name !== undefined &&
      (typeof req.body.name !== "string" ||
        req.body.name.trim().length === 0)
    ) {
      return res.status(400).json({
        success: false,
        message: "Name must be a non-empty string"
      });
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "name")) {
      workflow.name = req.body.name;
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "description")) {
      workflow.description = req.body.description;
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "nodes")) {
      workflow.nodes = req.body.nodes;
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "edges")) {
      workflow.edges = req.body.edges;
    }

    await workflow.save();

    return res.status(200).json({
      success: true,
      message: "Workflow updated",
      workflow
    });
  } catch (error) {
    const formattedError = formatWorkflowError(error);

    if (formattedError) {
      return res.status(formattedError.statusCode).json({
        success: false,
        message: formattedError.message
      });
    }

    return next(error);
  }
};

exports.publishWorkflow = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid workflow ID"
      });
    }

    const workflow = await findOwnedWorkflow(
      req.params.id,
      req.user._id
    );

    if (!workflow) {
      return res.status(404).json({
        success: false,
        message: "Workflow not found"
      });
    }

    if (workflow.status === "published") {
      return res.status(409).json({
        success: false,
        message: "Workflow is already published"
      });
    }

    await validatePublishableWorkflow(workflow);

    workflow.status = "published";
    workflow.publishedAt = new Date();
    workflow.version += 1;

    await workflow.save();

    return res.status(200).json({
      success: true,
      message: "Workflow published",
      workflow
    });
  } catch (error) {
    const formattedError = formatWorkflowError(error);

    if (formattedError) {
      return res.status(formattedError.statusCode).json({
        success: false,
        message: formattedError.message
      });
    }

    return next(error);
  }
};

exports.deleteWorkflow = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid workflow ID"
      });
    }

    const workflow = await findOwnedWorkflow(
      req.params.id,
      req.user._id
    );

    if (!workflow) {
      return res.status(404).json({
        success: false,
        message: "Workflow not found"
      });
    }

    if (workflow.status === "published") {
      return res.status(409).json({
        success: false,
        message: "Published workflows cannot be deleted"
      });
    }

    await workflow.deleteOne();

    return res.status(200).json({
      success: true,
      message: "Workflow deleted",
      workflowId: workflow._id
    });
  } catch (error) {
    return next(error);
  }
};
