// FIXTURE component for the whole-flow `0 migrate` e2e (e-f36). A typed Next/React surface that reads
// its data from Contentful — the migration extracts a MARKUP-FREE KitSchema from the props and a
// SkillFile + ToolDecl from the data access (never the JSX, never the query code). NOT a real app.
import { createClient } from "contentful";

interface PostListProps {
  heading: string;
  posts: number;
  category: string;
}

export default function PostList({ heading, posts, category }: PostListProps) {
  const client = createClient({
    space: process.env.CONTENTFUL_SPACE_ID,
    accessToken: process.env.CONTENTFUL_ACCESS_TOKEN,
  });
  void client;
  return (
    <section>
      <h1>{heading}</h1>
      <p>
        {posts} posts in {category}
      </p>
    </section>
  );
}
