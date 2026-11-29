import { PageHeader } from '@/components/shared';
import { useSession } from '@/lib/session';
export default function About() {
  const { brand } = useSession();
  return (
    <>
      <PageHeader
        eyebrow="Company information"
        title="Aero Group"
        description={brand.organization}
      />
      <section className="panel max-w-2xl">
        <img
          src="/brand/logo.png"
          alt="Aero Group logo"
          className="h-24 w-auto object-contain bg-white rounded-lg p-2 mb-6"
        />
        <h2>{brand.organization}</h2>
        <p className="muted mt-3 mb-6">{brand.description}</p>
        {[
          ['Office', brand.address],
          ['Telephone', brand.phone],
          ['Mobile', brand.mobile],
          ['Email', brand.email],
        ].map(([label, value]) => (
          <div className="contact-field" key={label}>
            <small>{label}</small>
            {value}
          </div>
        ))}
        <a
          className="record-link inline-block mt-6"
          href={brand.website}
          target="_blank"
          rel="noreferrer"
        >
          Visit company website
        </a>
      </section>
    </>
  );
}
