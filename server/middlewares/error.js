import { envMode } from "../index.js";

const errorMiddleware = (err, req, res, next) => {
  err.message ||= "Internal Server Error";
  err.statusCode ||= 500;

  // Prisma's unique constraint violation (replaces Mongo's err.code === 11000)
  if (err.code === "P2002") {
    const fields = Array.isArray(err.meta?.target)
      ? err.meta.target.join(",")
      : err.meta?.target || "field";
    err.message = `Duplicate field - ${fields}`;
    err.statusCode = 400;
  }

  // Prisma's "record not found" for a malformed/invalid id lookup
  // (replaces Mongoose's CastError on a bad ObjectId)
  if (err.code === "P2025" || err.name === "NotFoundError") {
    err.message = `Record not found`;
    err.statusCode = 404;
  }

  const response = {
    success: false,
    message: err.message,
  };

  if (envMode === "DEVELOPMENT") {
    response.error = err;
  }

  return res.status(err.statusCode).json(response);
};

const TryCatch = (passedFunc) => async (req, res, next) => {
  try {
    await passedFunc(req, res, next);
  } catch (error) {
    next(error);
  }
};

export { errorMiddleware, TryCatch };
