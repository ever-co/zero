// FIXTURE component for the whole-flow `0 migrate` e2e (e-f36). A second typed surface (no data access)
// so the migration extracts MULTIPLE markup-free schemas. NOT a real app — never built or rendered.
interface AuthorCardProps {
  name: string;
  bio: string;
  avatarUrl: string;
}

export default function AuthorCard({ name, bio, avatarUrl }: AuthorCardProps) {
  return (
    <aside>
      <img src={avatarUrl} alt={name} />
      <h2>{name}</h2>
      <p>{bio}</p>
    </aside>
  );
}
