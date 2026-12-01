"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports.apiRequest = apiRequest;
exports.API_BASE_URL = void 0;

function ownKeys(object, enumerableOnly) { var keys = Object.keys(object); if (Object.getOwnPropertySymbols) { var symbols = Object.getOwnPropertySymbols(object); if (enumerableOnly) symbols = symbols.filter(function (sym) { return Object.getOwnPropertyDescriptor(object, sym).enumerable; }); keys.push.apply(keys, symbols); } return keys; }

function _objectSpread(target) { for (var i = 1; i < arguments.length; i++) { var source = arguments[i] != null ? arguments[i] : {}; if (i % 2) { ownKeys(source, true).forEach(function (key) { _defineProperty(target, key, source[key]); }); } else if (Object.getOwnPropertyDescriptors) { Object.defineProperties(target, Object.getOwnPropertyDescriptors(source)); } else { ownKeys(source).forEach(function (key) { Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(source, key)); }); } } return target; }

function _defineProperty(obj, key, value) { if (key in obj) { Object.defineProperty(obj, key, { value: value, enumerable: true, configurable: true, writable: true }); } else { obj[key] = value; } return obj; }

var API_BASE_URL = 'http://127.0.0.1:8000';
exports.API_BASE_URL = API_BASE_URL;

function apiRequest(endpoint) {
  var options,
      token,
      headers,
      response,
      responseText,
      data,
      message,
      error,
      _args = arguments;
  return regeneratorRuntime.async(function apiRequest$(_context) {
    while (1) {
      switch (_context.prev = _context.next) {
        case 0:
          options = _args.length > 1 && _args[1] !== undefined ? _args[1] : {};
          token = localStorage.getItem('access_token');
          headers = _objectSpread({
            Accept: 'application/json'
          }, options.body ? {
            'Content-Type': 'application/json'
          } : {}, {}, options.headers);

          if (token) {
            headers.Authorization = "Bearer ".concat(token);
          }

          _context.next = 6;
          return regeneratorRuntime.awrap(fetch("".concat(API_BASE_URL).concat(endpoint), _objectSpread({}, options, {
            headers: headers
          })));

        case 6:
          response = _context.sent;
          _context.next = 9;
          return regeneratorRuntime.awrap(response.text());

        case 9:
          responseText = _context.sent;
          data = null;

          if (responseText) {
            try {
              data = JSON.parse(responseText);
            } catch (_unused) {
              data = {
                detail: responseText
              };
            }
          }

          if (response.ok) {
            _context.next = 18;
            break;
          }

          message = data && data.detail || "API request failed (".concat(response.status, ")");
          error = new Error(typeof message === 'string' ? message : JSON.stringify(message));
          error.status = response.status;
          error.data = data;
          throw error;

        case 18:
          return _context.abrupt("return", data);

        case 19:
        case "end":
          return _context.stop();
      }
    }
  });
}
//# sourceMappingURL=apiClient.dev.js.map
