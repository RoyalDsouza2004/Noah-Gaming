import { validationResult } from 'express-validator';

export const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const mapped = errors.array().map((err) => ({
      field: err.path || err.param,
      message: err.msg,
    }));
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: mapped[0]?.message || 'Validation failed',
      errors: mapped,
      requestId: req.requestId,
    });
  }
  next();
};
