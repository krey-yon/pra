export type DescriptionSchema = {
  title: string | null;
  managedBody: string;
};

export type DescriptionWork = {
  workItemId: string;
  pullRequestNumber: number;
  schema: DescriptionSchema;
};

export function createDescriptionWork(input: {
  workItemId: string;
  pullRequestNumber: number;
  title: string | null;
  managedBody: string;
}): DescriptionWork {
  return {
    workItemId: input.workItemId,
    pullRequestNumber: input.pullRequestNumber,
    schema: { title: input.title, managedBody: input.managedBody },
  };
}
