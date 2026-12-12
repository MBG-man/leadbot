export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: "Route not found",
    request_id: req.id
  });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error?.name === "ZodError") {
    return res.status(400).json({
      success: false,
      message: "Request validation failed",
      errors: error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  if (error?.type === "entity.parse.failed" || error?.status === 400) {
    return res.status(400).json({
      success: false,
      message: "Request body is invalid",
      request_id: req.id
    });
  }

  if (error?.type === "entity.too.large" || error?.status === 413) {
    return res.status(413).json({
      success: false,
      message: "Request body is too large",
      request_id: req.id
    });
  }

  if (error?.message === "Origin is not allowed by CORS") {
    return res.status(403).json({
      success: false,
      message: "Origin is not allowed",
      request_id: req.id
    });
  }

  // PostgreSQL constraint errors. Never expose raw SQL or database details.
  if (error?.code === "23503") {
    return res.status(404).json({
      success: false,
      message: "The referenced record was not found for this company"
    });
  }

  if (error?.code === "23505") {
    return res.status(409).json({
      success: false,
      message: "A record with these details already exists"
    });
  }

  if (error?.code === "23514" || error?.code === "22P02") {
    return res.status(400).json({
      success: false,
      message: "The supplied data is invalid"
    });
  }

  // Log only a safe message and request ID; do not log request bodies or keys.
  console.error("Unhandled request error:", {
    requestId: req.id,
    code: error?.code
  });

  return res.status(500).json({
    success: false,
    message: "An unexpected server error occurred",
    request_id: req.id
  });
}
