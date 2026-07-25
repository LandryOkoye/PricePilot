// Mock payment middleware — behavior to be specified.

function mockX402(req, res, next) {
  next();
}

module.exports = mockX402;
