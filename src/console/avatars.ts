export const profileAvatars = [
  "cat",
  "chicken",
  "dog",
  "gorilla",
  "lion",
  "meerkat",
  "panda",
  "penguin",
  "rabbit",
] as const;

export function profileAvatarUrl(accountId: string) {
  let index = 0;
  for (const character of accountId) {
    index = (index * 31 + character.codePointAt(0)!) % profileAvatars.length;
  }
  return `/assets/avatars/${profileAvatars[index]}.png`;
}
