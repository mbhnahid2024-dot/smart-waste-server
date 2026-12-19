import mongoose from 'mongoose';
import { connectDB } from '../config/db';
import { Category } from '../models/Category';
import { Area } from '../models/Area';
import { RecyclingCenter } from '../models/RecyclingCenter';

const img = (t: string, c: string) => `https://placehold.co/800x500/${c}/ffffff?text=${encodeURIComponent(t)}`;

const categories = [
  { name: 'Plastic', description: 'Bottles, containers and packaging made of plastic.', pricePerKg: 15, examples: ['PET bottles', 'Plastic containers', 'Shampoo bottles'], image: img('Plastic', '15803d') },
  { name: 'Paper', description: 'Newspapers, cardboard, office paper and magazines.', pricePerKg: 8, examples: ['Newspaper', 'Cardboard boxes', 'Office paper'], image: img('Paper', '0f766e') },
  { name: 'Glass', description: 'Glass bottles and jars.', pricePerKg: 6, examples: ['Glass bottles', 'Jars'], image: img('Glass', '0369a1') },
  { name: 'Metal', description: 'Aluminium cans, tin cans, iron and scrap metal.', pricePerKg: 25, examples: ['Aluminium cans', 'Tin cans', 'Scrap iron'], image: img('Metal', '475569') },
  { name: 'E-Waste', description: 'Old electronics, cables and small appliances.', pricePerKg: 30, examples: ['Phone chargers', 'Old keyboards', 'Cables'], image: img('E-Waste', '7c3aed') },
  { name: 'Organic', description: 'Food scraps and garden waste suitable for composting.', pricePerKg: 4, examples: ['Vegetable peels', 'Leaves', 'Fruit waste'], image: img('Organic', 'b45309') },
];
const areas = [
  { name: 'Gulshan', city: 'Dhaka', description: 'Gulshan 1 and 2' },
  { name: 'Dhanmondi', city: 'Dhaka', description: 'Dhanmondi residential area' },
  { name: 'Uttara', city: 'Dhaka', description: 'Uttara sectors' },
  { name: 'Agrabad', city: 'Chattogram', description: 'Agrabad commercial area' },
  { name: 'Nasirabad', city: 'Chattogram', description: 'Nasirabad housing' },
];
const centers = [
  { name: 'GreenCycle Center', location: 'Tejgaon, Dhaka' },
  { name: 'EcoRecover Plant', location: 'Kalurghat, Chattogram' },
];

(async () => {
  await connectDB();
  for (const c of categories) await Category.updateOne({ name: c.name }, { $setOnInsert: c }, { upsert: true });
  for (const a of areas) await Area.updateOne({ name: a.name, city: a.city }, { $setOnInsert: a }, { upsert: true });
  for (const c of centers) await RecyclingCenter.updateOne({ name: c.name }, { $setOnInsert: c }, { upsert: true });
  console.log('Seed complete: categories, areas and recycling centers are ready.');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
