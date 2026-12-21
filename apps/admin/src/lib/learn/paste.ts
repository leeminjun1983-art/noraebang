/**
 * D-122: a channel address or handle ("@name", /channel/, /c/, /user/) rather than video links.
 * D-125: also a bare channel id (UC and 22 more characters, as YouTube shows it), and handles in any script.
 */
export const isChannelText = (text: string): boolean => {
  const value = text.trim();
  if (/\s/.test(value)) return false;
  return /^UC[A-Za-z0-9_-]{22}$/.test(value) || /^@[\p{L}\p{N}._-]{3,}$/u.test(value) || /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:@[^/?#]+|channel\/UC[A-Za-z0-9_-]{22}|c\/[^/?#]+|user\/[^/?#]+)/i.test(value);
};
