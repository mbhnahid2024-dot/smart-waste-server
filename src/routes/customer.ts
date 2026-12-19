import { Router } from "express";
import { z } from "zod";
import { authenticate, requireRole } from "../middleware/auth";
import { usersCol } from "../config/db";
import { Category } from "../models/Category";
import { Area } from "../models/Area";
import { CollectionRequest } from "../models/CollectionRequest";
import { Payment } from "../models/Payment";
import { HttpError, asyncHandler } from "../utils/errors";
import {
  oid,
  pageMeta,
  paging,
  requestFilter,
  requestNumber,
  round2,
} from "../utils/helpers";
import { timelineEntry } from "../utils/workflow";
import { notify } from "../utils/notify";
import { Types } from "mongoose";

export const customerRouter = Router();
customerRouter.use(authenticate, requireRole("customer"));

const createSchema = z.object({
  items: z
    .array(
      z.object({
        categoryId: z.string().min(1),
        estimatedWeight: z.coerce
          .number()
          .min(0.1, "Minimum 0.1 kg")
          .max(10000),
        description: z.string().max(500).optional().default(""),
        image: z.string().url().optional().or(z.literal("")).default(""),
      }),
    )
    .min(1, "Select at least one waste category")
    .max(20),
  areaId: z.string().min(1, "Select a service area"),
  address: z.string().trim().min(5, "Address is too short").max(300),
  preferredDate: z
    .string()
    .refine((d) => !isNaN(Date.parse(d)), "Invalid date"),
  preferredTimeSlot: z.string().trim().min(2).max(50),
  instructions: z.string().max(500).optional().default(""),
});

customerRouter.get(
  "/stats",
  asyncHandler(async (req, res) => {
    const me = req.user!.id;
    const [totals] = await CollectionRequest.aggregate([
      { $match: { customer: me } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          pending: {
            $sum: {
              $cond: [{ $in: ["$status", ["REQUESTED", "APPROVED"]] }, 1, 0],
            },
          },
          scheduled: {
            $sum: { $cond: [{ $eq: ["$status", "SCHEDULED"] }, 1, 0] },
          },
          completed: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
        },
      },
    ]);
    const [waste] = await CollectionRequest.aggregate([
      { $match: { customer: me } },
      { $unwind: "$items" },
      {
        $group: {
          _id: null,
          kg: { $sum: { $ifNull: ["$items.actualWeight", 0] } },
        },
      },
    ]);
    const [paid] = await Payment.aggregate([
      { $match: { customer: me, status: "PAID" } },
      { $group: { _id: null, amount: { $sum: "$amount" } } },
    ]);
    const statusOverview = await CollectionRequest.aggregate([
      { $match: { customer: me } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);
    const recent = await CollectionRequest.find({ customer: me })
      .sort({ createdAt: -1 })
      .limit(5)
      .select(
        "requestNumber status paymentStatus estimatedFee finalFee createdAt",
      );
    res.json({
      success: true,
      data: {
        totalRequests: totals?.total || 0,
        pendingRequests: totals?.pending || 0,
        scheduledPickups: totals?.scheduled || 0,
        completedCollections: totals?.completed || 0,
        totalWasteCollected: round2(waste?.kg || 0),
        totalAmountPaid: round2(paid?.amount || 0),
        statusOverview: statusOverview.map((s) => ({
          status: s._id,
          count: s.count,
        })),
        recent,
      },
    });
  }),
);

customerRouter.post(
  "/requests",
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    const date = new Date(body.preferredDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (date < today)
      throw new HttpError(400, "Preferred date cannot be in the past");

    const area = await Area.findOne({
      _id: oid(body.areaId, "area"),
      isActive: true,
    });
    if (!area)
      throw new HttpError(400, "Selected area is not an active service area");

    const ids = body.items.map((i) => i.categoryId);
    if (new Set(ids).size !== ids.length)
      throw new HttpError(400, "Each category can only be selected once");
    const cats = await Category.find({
      _id: { $in: ids.map((i) => oid(i, "category")) },
      isActive: true,
    });
    if (cats.length !== ids.length)
      throw new HttpError(
        400,
        "One or more categories are inactive or not found",
      );

    // Prices come from the DATABASE, never from the browser
    const items = body.items.map((i) => {
      const c = cats.find((x) => String(x._id) === i.categoryId)!;
      return {
        category: c._id,
        categoryName: c.name,
        categoryImage: c.image,
        pricePerKg: c.pricePerKg,
        estimatedWeight: i.estimatedWeight,
        description: i.description,
        image: i.image,
      };
    });
    const estimatedFee = round2(
      items.reduce((s, i) => s + i.estimatedWeight * i.pricePerKg, 0),
    );
    const u = req.user!;

    const doc = await CollectionRequest.create({
      requestNumber: requestNumber(),
      customer: u.id,
      customerName: u.name,
      customerEmail: u.email,
      customerPhone: u.phone,
      items,
      area: area._id,
      areaName: area.name,
      city: area.city,
      address: body.address,
      preferredDate: date,
      preferredTimeSlot: body.preferredTimeSlot,
      instructions: body.instructions,
      estimatedFee,
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      timeline: [timelineEntry("REQUESTED", "Request submitted")],
    });

    await notify(
      u.id,
      "Request submitted",
      `Your request ${doc.requestNumber} was submitted.`,
      `/dashboard/requests/${doc._id}`,
    );
    const admins = await usersCol()
      .find({ role: "admin" })
      .project({ _id: 1 })
      .toArray();
    await Promise.all(
      admins.map((a) =>
        notify(
          String(a._id),
          "New collection request",
          `${doc.requestNumber} from ${u.name}`,
          "/admin/requests",
        ),
      ),
    );

    res
      .status(201)
      .json({
        success: true,
        message: "Request submitted successfully",
        data: doc,
      });
  }),
);

customerRouter.get(
  "/requests",
  asyncHandler(async (req, res) => {
    const { page, limit, skip, sort } = paging(req.query);
    const filter = requestFilter(req.query, { customer: req.user!.id });
    const [data, total] = await Promise.all([
      CollectionRequest.find(filter)
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .select("-timeline -items.description"),
      CollectionRequest.countDocuments(filter),
    ]);
    res.json({ success: true, data, meta: pageMeta(total, page, limit) });
  }),
);

customerRouter.get(
  "/requests/:id",
  asyncHandler(async (req, res) => {
    const doc = await CollectionRequest.findOne({
      _id: oid(req.params.id),
      customer: req.user!.id,
    });
    if (!doc) throw new HttpError(404, "Request not found");
    const payments = await Payment.find({ request: doc._id }).sort({
      createdAt: -1,
    });
    res.json({ success: true, data: doc, payments });
  }),
);

customerRouter.patch(
  "/requests/:id/cancel",
  asyncHandler(async (req, res) => {
    const reason =
      z.object({ reason: z.string().max(300).optional() }).parse(req.body)
        .reason || "";
    const doc = await CollectionRequest.findOneAndUpdate(
      {
        _id: oid(req.params.id),
        customer: req.user!.id,
        status: { $in: ["REQUESTED", "APPROVED", "SCHEDULED"] },
      },
      {
        status: "CANCELLED",
        $push: {
          timeline: timelineEntry(
            "CANCELLED",
            reason || "Cancelled by customer",
          ),
        },
      },
      { new: true },
    );
    if (!doc)
      throw new HttpError(409, "This request can no longer be cancelled");
    await notify(
      doc.operator,
      "Request cancelled",
      `${doc.requestNumber} was cancelled by the customer.`,
      "/operator/requests",
    );
    res.json({ success: true, message: "Request cancelled", data: doc });
  }),
);

customerRouter.get(
  "/payments",
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = paging(req.query);
    const filter: any = { customer: req.user!.id };
    if (req.query.status) filter.status = String(req.query.status);
    const [data, total] = await Promise.all([
      Payment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select("-gatewayResponse"),
      Payment.countDocuments(filter),
    ]);
    res.json({ success: true, data, meta: pageMeta(total, page, limit) });
  }),
);

customerRouter.get(
  "/payments/:id",
  asyncHandler(async (req, res) => {
    const data = await Payment.findOne({
      _id: oid(req.params.id),
      customer: req.user!.id,
    }).select("-gatewayResponse");
    if (!data) throw new HttpError(404, "Payment not found");
    res.json({ success: true, data });
  }),
);

// Customers can only change name / phone / image. Never role or email.
customerRouter.patch(
  "/profile",
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(2).max(80),
        phone: z
          .string()
          .trim()
          .regex(/^[+\d][\d\s-]{6,17}$/, "Invalid phone number"),
        image: z.string().url().optional().or(z.literal("")),
      })
      .parse(req.body);
    const set: any = {
      name: body.name,
      phone: body.phone,
      updatedAt: new Date(),
    };
    if (body.image !== undefined) set.image = body.image;
    await usersCol().updateOne(
      { _id: new Types.ObjectId(req.user!.id) } as any,
      { $set: set },
    );
    res.json({
      success: true,
      message: "Profile updated",
      data: { ...req.user, ...set },
    });
  }),
);
