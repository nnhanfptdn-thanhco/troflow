import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { signAuthToken, verifyAuthToken, type AuthClaims } from './auth.ts';
import {
  DuplicateInvoiceError,
  NotFoundError,
  TroFlowStore,
  ValidationError,
} from './db.ts';
import { openApiSpec } from './openapi.ts';

type Variables = {
  auth: AuthClaims;
};

const loginSchema = z.object({
  role: z.enum(['LANDLORD', 'TENANT']),
  roomId: z.string().min(1).optional(),
});

const createRoomSchema = z.object({
  code: z.string().min(2).max(24),
  floor: z.number().int().min(0).max(50),
  areaSqm: z.number().positive().max(200),
  baseRentVnd: z.number().int().min(0),
  serviceFeeVnd: z.number().int().min(0).default(150000),
  status: z.enum(['OCCUPIED', 'VACANT', 'MAINTENANCE']),
  tenantName: z.string().max(120).nullable().optional(),
  tenantPhone: z.string().max(32).nullable().optional(),
  leaseStart: z.string().nullable().optional(),
  leaseEnd: z.string().nullable().optional(),
  lastElectricKwh: z.number().int().min(0).optional(),
  lastWaterM3: z.number().int().min(0).optional(),
});

const generateInvoiceSchema = z.object({
  roomId: z.string().min(1),
  billingMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Tháng chốt sổ phải theo định dạng YYYY-MM'),
  tariffMode: z.enum(['FLAT', 'EVN_TIERED']),
  newElectric: z.number().finite().min(0),
  newWater: z.number().finite().min(0),
  dueDate: z.string().optional(),
});

const paymentSchema = z.object({
  amountVnd: z.number().finite().positive(),
  note: z.string().max(240).optional().default(''),
});

export function createTroFlowApp(store: TroFlowStore = new TroFlowStore(':memory:')) {
  const app = new Hono<{ Variables: Variables }>();

  app.use('/api/*', cors());

  app.get('/api/health', (c) => {
    return c.json({ status: 'ok', service: 'troflow-api', timestamp: new Date().toISOString() });
  });

  app.get('/api/openapi.json', (c) => {
    return c.json(openApiSpec);
  });

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Thông tin đăng nhập không hợp lệ.' }, 400);
    }

    if (parsed.data.role === 'TENANT' && !parsed.data.roomId) {
      return c.json({ error: 'Tài khoản khách thuê cần gắn với một mã phòng (roomId).' }, 400);
    }

    const token = signAuthToken({
      sub: parsed.data.role === 'LANDLORD' ? 'landlord-owner' : `tenant-${parsed.data.roomId}`,
      role: parsed.data.role,
      roomId: parsed.data.role === 'TENANT' ? parsed.data.roomId : undefined,
    });

    return c.json({
      token,
      role: parsed.data.role,
      roomId: parsed.data.roomId || null,
    });
  });

  app.use('/api/dashboard/*', async (c, next) => {
    const header = c.req.header('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const claims = verifyAuthToken(token);
    if (!claims) return c.json({ error: 'Unauthorized' }, 401);
    c.set('auth', claims);
    await next();
  });

  app.use('/api/rooms*', async (c, next) => {
    const header = c.req.header('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const claims = verifyAuthToken(token);
    if (!claims) return c.json({ error: 'Unauthorized' }, 401);
    c.set('auth', claims);
    await next();
  });

  app.use('/api/invoices*', async (c, next) => {
    const header = c.req.header('Authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const claims = verifyAuthToken(token);
    if (!claims) return c.json({ error: 'Unauthorized' }, 401);
    c.set('auth', claims);
    await next();
  });

  app.get('/api/dashboard/summary', (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'LANDLORD') {
      return c.json({ error: 'Chỉ chủ trọ mới được xem tổng quan doanh thu.' }, 403);
    }
    return c.json({ summary: store.getSummary(), auditLogs: store.getAuditLogs() });
  });

  app.get('/api/rooms', (c) => {
    const auth = c.get('auth');
    const rooms = auth.role === 'TENANT' ? store.getRooms(auth.roomId) : store.getRooms();
    return c.json({ rooms });
  });

  app.post('/api/rooms', async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'LANDLORD') {
      return c.json({ error: 'Chỉ chủ trọ mới có quyền thêm phòng.' }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = createRoomSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu phòng không hợp lệ.' }, 400);
    }

    try {
      const room = store.createRoom(parsed.data);
      return c.json({ room }, 201);
    } catch (err) {
      if (err instanceof ValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.get('/api/invoices', (c) => {
    const auth = c.get('auth');
    const invoices = auth.role === 'TENANT' ? store.getInvoices(auth.roomId) : store.getInvoices();
    return c.json({ invoices });
  });

  app.post('/api/invoices/generate', async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'LANDLORD') {
      return c.json({ error: 'Chỉ chủ trọ mới được phép lập hóa đơn.' }, 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = generateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || 'Dữ liệu lập hóa đơn không hợp lệ.' }, 400);
    }

    try {
      const invoice = store.generateInvoice(parsed.data);
      return c.json({ invoice }, 201);
    } catch (err) {
      if (err instanceof DuplicateInvoiceError) return c.json({ error: err.message }, 409);
      if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
      if (err instanceof ValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.post('/api/invoices/:id/payments', async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'LANDLORD') {
      return c.json({ error: 'Chỉ chủ trọ mới được xác nhận thanh toán.' }, 403);
    }

    const invoiceId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = paymentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message || 'Số tiền thanh toán không hợp lệ.' }, 400);
    }

    try {
      const invoice = store.recordPayment(invoiceId, parsed.data.amountVnd, parsed.data.note);
      return c.json({ invoice });
    } catch (err) {
      if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
      if (err instanceof ValidationError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  return app;
}
