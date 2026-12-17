const express = require("express");
const {
  createWorkflow,
  listWorkflows,
  getWorkflow,
  updateWorkflow,
  publishWorkflow,
  deleteWorkflow
} = require("../controllers/workflowController");
const { authenticate } = require("../middleware/authMiddleware");

const router = express.Router();

router.use(authenticate);

router.post("/", createWorkflow);
router.get("/", listWorkflows);
router.get("/:id", getWorkflow);
router.put("/:id", updateWorkflow);
router.patch("/:id/publish", publishWorkflow);
router.delete("/:id", deleteWorkflow);

module.exports = router;
