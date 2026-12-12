export function rejectMismatchedCompanyId(req, res, next) {
  const supplied =
    req.body?.company_id ??
    req.query?.company_id ??
    req.params?.company_id;

  if (supplied && supplied !== req.companyId) {
    return res.status(403).json({
      success: false,
      message: "You are not allowed to access another company's records"
    });
  }

  next();
}
