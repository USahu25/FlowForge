const express = require("express");

const jsonBodyParser = express.json({
  limit: "1mb"
});

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error && error.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Request body is too large"
    });
  }

  if (
    error instanceof SyntaxError &&
    error.status === 400 &&
    "body" in error
  ) {
    return res.status(400).json({
      success: false,
      message: "Malformed JSON request body"
    });
  }

  console.error("Unhandled request error:", error.message);

  return res.status(500).json({
    success: false,
    message: "Internal server error"
  });
}

module.exports = {
  jsonBodyParser,
  errorHandler
};
