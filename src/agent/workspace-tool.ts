export type WorkspaceTool = {
  name: "read_file";
  description: string;
};

export function workspaceReadTool(): WorkspaceTool {
  return {
    name: "read_file",
    description: "Read a file from the pull request checkout.",
  };
}
