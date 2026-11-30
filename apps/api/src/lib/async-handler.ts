import type { NextFunction, Request, RequestHandler, Response } from "express";

// Express 4 does not catch rejected promises, so every async route goes through this.
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}
