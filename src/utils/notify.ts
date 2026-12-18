import { Notification } from '../models/Notification';

export async function notify(user: string | null | undefined, title: string, message: string, link = '') {
  if (!user) return;
  try {
    await Notification.create({ user, title, message, link });
  } catch (e) {
    console.error('notify failed', e);
  }
}
