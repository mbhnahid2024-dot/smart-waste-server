import { Schema, model } from 'mongoose';

const schema = new Schema(
  {
    user: { type: String, required: true, index: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    link: { type: String, default: '' },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const Notification = model('Notification', schema);
