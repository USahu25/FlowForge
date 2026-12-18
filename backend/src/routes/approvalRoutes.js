const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const { createApprovalController } = require("../controllers/approvalController");

function createApprovalRouter({
  authenticateMiddleware = authenticate,
  controller = createApprovalController()
} = {}) {
  const router = express.Router();
  router.use(authenticateMiddleware);
  router.get("/pending", controller.listPendingApprovals);
  router.post("/:executionId/:nodeId/respond", controller.respondToApproval);
  return router;
}

const router = createApprovalRouter();
router.createApprovalRouter = createApprovalRouter;

module.exports = router;
