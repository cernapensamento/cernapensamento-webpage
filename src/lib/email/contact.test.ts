import { describe, it, expect } from 'vitest';
import { renderContactEmail } from './contact';

describe('renderContactEmail', () => {
  it('renders localized predefined referral source in HTML and plain text', () => {
    const rendered = renderContactEmail({
      fullName: 'Rosalía de Castro',
      email: 'rosalia@cerna.gal',
      subject: 'Pregunta',
      referralSource: 'social_media',
      message: 'Ola!',
      lang: 'es',
    });

    expect(rendered.html).toContain('<strong>Cómo nos conociste:</strong> Redes sociales');
    expect(rendered.text).toContain('Cómo nos conociste: Redes sociales');
  });

  it('renders custom "other" referral source with escaped HTML and clean plain text', () => {
    const rendered = renderContactEmail({
      fullName: 'Rosalía',
      email: 'rosalia@cerna.gal',
      subject: 'Pregunta',
      referralSource: 'other',
      referralSourceOther: 'Podcast <script>x</script>',
      message: 'Ola!',
      lang: 'gl',
    });

    expect(rendered.html).toContain(
      '<strong>Como nos coñeciches:</strong> Outro: Podcast &lt;script&gt;x&lt;/script&gt;'
    );
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.text).toContain('Como nos coñeciches: Outro: Podcast <script>x</script>');
  });
});
