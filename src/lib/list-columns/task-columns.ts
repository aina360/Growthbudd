/**
 * The Tasks list's built-in columns. A plain module on purpose: the server page
 * reads it, and the fields module beside it pulls in database code the browser
 * must not get. The row's tick boxes and its actions are not columns.
 */
export function taskColumns({ clientFirst, showPan }: { clientFirst: boolean; showPan: boolean }) {
  const task = { key: "title", label: "Task", required: true };
  const client = [{ key: "client", label: "Client / Lead" }, ...(showPan ? [{ key: "pan", label: "PAN" }] : [])];
  return [
    ...(clientFirst ? [...client, task] : [task, ...client]),
    { key: "due", label: "Due" },
    { key: "priority", label: "Priority" },
    { key: "assignee", label: "Assigned to" },
    { key: "source", label: "Source" },
  ];
}

/** The columns that never move: the task itself, and for a firm that leads with the client, what is before it. */
export function taskPinned(clientFirst: boolean): string[] {
  return clientFirst ? ["client", "pan", "title"] : ["title"];
}
