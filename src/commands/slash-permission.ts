const allowedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export function mayRunSlashCommand(input: {
  association: string;
  senderLogin: string;
  authorLogin: string;
}): boolean {
  if (allowedAssociations.has(input.association.toUpperCase())) {
    return true;
  }
  if (input.senderLogin.length === 0 || input.authorLogin.length === 0) {
    return false;
  }
  return input.senderLogin === input.authorLogin;
}
