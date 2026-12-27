// Concrete tool impl (a genuine code body — exercises the AI-path tools case).
export default async function search(input: { query: string }): Promise<{ hits: string[] }> {
  return { hits: [input.query] };
}
