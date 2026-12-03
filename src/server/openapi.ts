export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'TroFlow Boarding House & VietQR API',
    version: '1.0.0',
    description:
      'REST API for boarding-house lease management, flat & EVN 6-tier electricity metering, idempotent invoicing, and EMVCo NAPAS 247 VietQR generation.',
  },
  paths: {
    '/api/health': {
      get: {
        summary: 'Health check',
        responses: { '200': { description: 'Service is running' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Issue signed HMAC Bearer token for LANDLORD or TENANT role',
        responses: {
          '200': { description: 'Signed token and role claims' },
          '400': { description: 'Invalid login payload' },
        },
      },
    },
    '/api/dashboard/summary': {
      get: {
        summary: 'Get occupancy and revenue KPIs (Landlord only)',
        responses: {
          '200': { description: 'Dashboard summary' },
          '403': { description: 'Forbidden for Tenant role' },
        },
      },
    },
    '/api/rooms': {
      get: {
        summary: 'List rooms (Tenant role returns only own assigned room)',
        responses: { '200': { description: 'Room list' } },
      },
      post: {
        summary: 'Create a new room (Landlord only)',
        responses: {
          '201': { description: 'Room created' },
          '403': { description: 'Forbidden for Tenant role' },
        },
      },
    },
    '/api/invoices': {
      get: {
        summary: 'List invoices (Tenant role strictly isolated to own room)',
        responses: { '200': { description: 'Invoice list with VietQR payload' } },
      },
    },
    '/api/invoices/generate': {
      post: {
        summary: 'Generate monthly utility invoice with idempotency protection (Landlord only)',
        responses: {
          '201': { description: 'Invoice created with VietQR EMVCo string' },
          '400': { description: 'Invalid meter reading' },
          '403': { description: 'Forbidden for Tenant role' },
          '409': { description: 'Duplicate invoice for same room and billing month' },
        },
      },
    },
    '/api/invoices/{id}/payments': {
      post: {
        summary: 'Record partial or full invoice payment (Landlord only)',
        responses: {
          '200': { description: 'Updated invoice and refreshed VietQR remaining amount' },
          '400': { description: 'Invalid or excessive payment amount' },
          '403': { description: 'Forbidden for Tenant role' },
          '404': { description: 'Invoice not found' },
        },
      },
    },
  },
};
