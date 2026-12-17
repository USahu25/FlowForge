const jwt = require("jsonwebtoken");
const User = require("../models/User");

const createToken = (user) =>
  jwt.sign(
    { id: user._id.toString(), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

const formatUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  role: user.role
});

const handleDuplicateEmail = (error, res) => {
  if (error && error.code === 11000) {
    res.status(409).json({
      success: false,
      message: "An account with this email already exists"
    });
    return true;
  }

  return false;
};

exports.register = async (req, res, next) => {
  try {
    const { name, email, password } = req.body;

    if (typeof name !== "string" || name.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Name must be a non-empty string"
      });
    }

    if (typeof email !== "string" || email.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Email must be a non-empty string"
      });
    }

    if (typeof password !== "string" || password.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Password must be a non-empty string"
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters"
      });
    }

    const normalizedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists"
      });
    }

    const user = await User.create({
      name: normalizedName,
      email: normalizedEmail,
      password,
      role: "user"
    });

    const token = createToken(user);

    return res.status(201).json({
      success: true,
      token,
      user: formatUser(user)
    });
  } catch (error) {
    if (handleDuplicateEmail(error, res)) {
      return;
    }

    return next(error);
  }
};

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (typeof email !== "string" || email.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Email must be a non-empty string"
      });
    }

    if (typeof password !== "string" || password.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Password must be a non-empty string"
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select(
      "+password"
    );

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    const token = createToken(user);

    return res.status(200).json({
      success: true,
      token,
      user: formatUser(user)
    });
  } catch (error) {
    return next(error);
  }
};

exports.getMe = (req, res) => {
  return res.status(200).json({
    success: true,
    user: formatUser(req.user)
  });
};
