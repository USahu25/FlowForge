require("dotenv").config({
  path: require("path").resolve(__dirname, "../.env")
});

const requiredEnvironmentVariables = ["MONGO_URI", "JWT_SECRET"];

for (const name of requiredEnvironmentVariables) {
  const value = process.env[name];

  if (!value || value.trim().length === 0) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
}

// Remove accidental surrounding whitespace from the configured values.
process.env.MONGO_URI = process.env.MONGO_URI.trim();
process.env.JWT_SECRET = process.env.JWT_SECRET.trim();

if (
  !process.env.MONGO_URI.startsWith("mongodb://") &&
  !process.env.MONGO_URI.startsWith("mongodb+srv://")
) {
  console.error(
    "Invalid MONGO_URI: it must start with mongodb:// or mongodb+srv://"
  );
  process.exit(1);
}

if (process.env.JWT_SECRET.length < 32) {
  console.error("Invalid JWT_SECRET: it must be at least 32 characters long");
  process.exit(1);
}

const PORT = Number(process.env.PORT || 5000);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error("Invalid PORT: it must be between 1 and 65535");
  process.exit(1);
}

const express = require("express");
const cors = require("cors");
const connectDB = require("./config/db");
const authRoutes = require("./routes/authRoutes");
const workflowRoutes = require("./routes/workflowRoutes");

const app = express();

app.use(cors());
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api/workflows", workflowRoutes);

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "FlowForge API is running!"
  });
});

app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found"
  });
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (
    err instanceof SyntaxError &&
    err.status === 400 &&
    "body" in err
  ) {
    return res.status(400).json({
      success: false,
      message: "Malformed JSON request body"
    });
  }

  console.error("Unhandled request error:", err.message);

  return res.status(500).json({
    success: false,
    message: "Internal server error"
  });
});

const startServer = async () => {
  try {
    await connectDB();

    app.listen(PORT, () => {
      console.log(`FlowForge server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

startServer();