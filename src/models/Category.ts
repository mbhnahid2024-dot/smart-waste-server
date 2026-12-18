import { Schema, model } from 'mongoose';

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    description: { type: String, required: true, trim: true },
    image: { type: String, required: true },
    pricePerKg: { type: Number, required: true, min: 0.01 },
    examples: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Category = model('Category', schema);
