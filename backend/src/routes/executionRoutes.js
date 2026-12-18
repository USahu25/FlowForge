const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const { createExecutionController } = require("../controllers/executionController");

function createExecutionRouter({
  authenticateMiddleware = authenticate,
  controller = createExecutionController()
} = {}) {
  const router = express.Router();
  router.use(authenticateMiddleware);
  router.post("/", controller.startExecution);
  router.get("/", controller.listExecutions);
  router.get("/:id", controller.getExecution);
  return router;
}

const router = createExecutionRouter();
router.createExecutionRouter = createExecutionRouter;

module.exports = router;
