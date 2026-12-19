import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import { publicRouter } from './public';
import { customerRouter } from './customer';
import { adminCatalogRouter } from './adminCatalog';
import { adminOperatorsRouter } from './adminOperators';
import { adminRequestsRouter } from './adminRequests';
import { operatorRouter } from './operator';
import { paymentsRouter } from './payments';
import { miscRouter } from './misc';

export const api = Router();

api.get('/health', (_req, res) => res.json({ success: true, message: 'Smart Waste API is running' }));
api.use(publicRouter);
api.use(miscRouter);
api.use('/customer', customerRouter);
api.use('/operator', operatorRouter);
api.use('/payments', paymentsRouter);
api.use('/admin', authenticate, requireRole('admin'), adminCatalogRouter, adminOperatorsRouter, adminRequestsRouter);
