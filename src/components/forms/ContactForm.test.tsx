import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ContactForm from './ContactForm';
import { getDictionaryClient } from '@/dictionaries/client';

const glContactDict = getDictionaryClient('gl').contactForm;

describe('ContactForm component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders all required form fields and labels', () => {
    render(<ContactForm dict={glContactDict} lang="gl" />);

    expect(screen.getByLabelText(/nome completo/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/asunto/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/como nos coñeciches/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/mensaxe/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/declaro que o contido é orixinal/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /enviar mensaxe/i })).toBeInTheDocument();
  });

  it('falls back cleanly to getDictionaryClient and useLocale when props are omitted', () => {
    render(<ContactForm />);

    expect(screen.getByLabelText(/nome completo/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: glContactDict.privacyLink })).toHaveAttribute(
      'href',
      '/gl/privacidad'
    );
  });

  it('supports a 3rd locale via injected dict without hardcoded strings', async () => {
    const user = userEvent.setup();
    const enContactDict = {
      fullName: 'Full Name',
      email: 'Email',
      subject: 'Subject',
      message: 'Message',
      submit: 'Send Message',
      submitting: 'Sending...',
      success: 'Message sent successfully.',
      fileUpload: 'Upload File (Optional PDF)',
      selectFile: 'Select File',
      uploadDesc: 'PDF up to 3.5MB',
      agreement: 'I accept the terms.',
      privacyLink: 'Read privacy policy',
      errorSize: 'File exceeds 3.5MB.',
      errorType: 'Only PDF files are allowed.',
      requiredName: 'Name is required',
      requiredEmail: 'Email is required',
      requiredSubject: 'Select a subject',
      requiredMessage: 'Message is required',
      requiredGuidelines: 'You must accept the terms',
      genericError: 'Error sending message',
      invalidEmail: 'Invalid email format',
      tooLong: 'Too long',
      rateLimited: 'Too many requests',
      sendFailed: 'Delivery failed',
      successNote: 'Thank you.',
      sendAnother: 'Send another',
      removeFile: 'Remove file',
      subjects: {
        placeholder: 'Select a subject',
        article: 'Article Submission',
        association: 'Membership Request',
        question: 'Question',
      },
    };

    render(<ContactForm dict={enContactDict} lang="en" />);

    expect(screen.getByRole('link', { name: 'Read privacy policy' })).toHaveAttribute(
      'href',
      '/en/privacidad'
    );

    await user.click(screen.getByRole('button', { name: /send message/i }));

    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(screen.getByText('Email is required')).toBeInTheDocument();
  });

  it('displays client-side validation errors when submitting empty form', async () => {
    const user = userEvent.setup();
    render(<ContactForm dict={glContactDict} lang="gl" />);

    const submitBtn = screen.getByRole('button', { name: /enviar mensaxe/i });
    await user.click(submitBtn);

    expect(screen.getByText('O nome é obrigatorio')).toBeInTheDocument();
    expect(screen.getByText('O correo é obrigatorio')).toBeInTheDocument();
    expect(screen.getByText('Selecciona un asunto')).toBeInTheDocument();
    expect(screen.getByText('Indica como nos coñeciches')).toBeInTheDocument();
    expect(screen.getByText('A mensaxe é obrigatoria')).toBeInTheDocument();
    expect(screen.getByText('Debes aceptar as condicións')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('validates email format before sending', async () => {
    const user = userEvent.setup();
    render(<ContactForm dict={glContactDict} lang="gl" />);

    await user.type(screen.getByLabelText(/nome completo/i), 'Rosalía');
    await user.type(screen.getByLabelText(/^email/i), 'invalid-email');
    await user.selectOptions(screen.getByLabelText(/asunto/i), 'Envío de Artigo');
    await user.selectOptions(screen.getByLabelText(/como nos coñeciches/i), 'social_media');
    await user.type(screen.getByLabelText(/mensaxe/i), 'Texto de proba');
    await user.click(screen.getByLabelText(/declaro que o contido é orixinal/i));

    await user.click(screen.getByRole('button', { name: /enviar mensaxe/i }));

    expect(screen.getByText('O formato do correo electrónico non é válido')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('validates invalid file type and allows removing an attached PDF', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<ContactForm dict={glContactDict} lang="gl" />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await user.upload(fileInput, txtFile);

    expect(screen.getByText(glContactDict.errorType)).toBeInTheDocument();

    const pdfFile = new File(['%PDF-1.4'], 'ensaio.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, pdfFile);
    expect(screen.getByText('ensaio.pdf')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: glContactDict.removeFile }));
    expect(screen.queryByText('ensaio.pdf')).not.toBeInTheDocument();
  });

  it('includes selected PDF file in submitted FormData and shows success screen', async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, id: 'test_123' }),
    });
    vi.stubGlobal('fetch', mockFetch);

    render(<ContactForm dict={glContactDict} lang="gl" />);

    await user.type(screen.getByLabelText(/nome completo/i), 'Rosalía de Castro');
    await user.type(screen.getByLabelText(/^email/i), 'rosalia@cerna.gal');
    await user.selectOptions(screen.getByLabelText(/asunto/i), 'Envío de Artigo');
    await user.selectOptions(screen.getByLabelText(/como nos coñeciches/i), 'friend');
    await user.type(screen.getByLabelText(/mensaxe/i), 'Proposta de ensaio');
    await user.click(screen.getByLabelText(/declaro que o contido é orixinal/i));

    // Create a mock PDF file
    const pdfFile = new File(['%PDF-1.4 mock content'], 'ensaio.pdf', { type: 'application/pdf' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    await user.upload(fileInput, pdfFile);

    // Verify file preview appears and unmounts the upload box
    expect(screen.getByText('ensaio.pdf')).toBeInTheDocument();

    // Submit form
    await user.click(screen.getByRole('button', { name: /enviar mensaxe/i }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/contact', expect.objectContaining({
        method: 'POST',
      }));
    });

    const formDataSent: FormData = mockFetch.mock.calls[0][1].body;
    expect(formDataSent.get('fullName')).toBe('Rosalía de Castro');
    expect(formDataSent.get('email')).toBe('rosalia@cerna.gal');
    expect(formDataSent.get('subject')).toBe('Envío de Artigo');
    expect(formDataSent.get('referralSource')).toBe('friend');
    expect(formDataSent.get('referralSourceOther')).toBeNull();
    expect(formDataSent.get('lang')).toBe('gl');
    expect(formDataSent.get('message')).toBe('Proposta de ensaio');

    // CRITICAL: verify that the selected file is properly present in FormData
    const sentFile = formDataSent.get('file') as File;
    expect(sentFile).not.toBeNull();
    expect(sentFile.name).toBe('ensaio.pdf');

    // Verify success UI
    expect(await screen.findByText('Mensaxe enviada con éxito.')).toBeInTheDocument();
  });

  it('displays localized error alert when API returns send_failed', async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: 'send_failed' }),
    });
    vi.stubGlobal('fetch', mockFetch);

    render(<ContactForm dict={glContactDict} lang="gl" />);

    await user.type(screen.getByLabelText(/nome completo/i), 'Rosalía');
    await user.type(screen.getByLabelText(/^email/i), 'rosalia@cerna.gal');
    await user.selectOptions(screen.getByLabelText(/asunto/i), 'Pregunta');
    await user.selectOptions(screen.getByLabelText(/como nos coñeciches/i), 'social_media');
    await user.type(screen.getByLabelText(/mensaxe/i), 'Texto');
    await user.click(screen.getByLabelText(/declaro que o contido é orixinal/i));

    await user.click(screen.getByRole('button', { name: /enviar mensaxe/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Non foi posible entregar a túa mensaxe polo momento. Por favor, téntao de novo máis tarde.'
    );
  });

  it('requires custom referralSourceOther when "other" is selected and clears it when switching away', async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, id: 'test_other' }),
    });
    vi.stubGlobal('fetch', mockFetch);

    render(<ContactForm dict={glContactDict} lang="gl" />);

    expect(screen.queryByLabelText(/especifica como nos coñeciches/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/nome completo/i), 'Rosalía');
    await user.type(screen.getByLabelText(/^email/i), 'rosalia@cerna.gal');
    await user.selectOptions(screen.getByLabelText(/asunto/i), 'Pregunta');
    await user.selectOptions(screen.getByLabelText(/como nos coñeciches/i), 'other');
    await user.type(screen.getByLabelText(/mensaxe/i), 'Texto');
    await user.click(screen.getByLabelText(/declaro que o contido é orixinal/i));

    const otherInput = screen.getByLabelText(/especifica como nos coñeciches/i);
    expect(otherInput).toBeInTheDocument();

    // Submitting with empty custom input should fail client validation
    await user.click(screen.getByRole('button', { name: /enviar mensaxe/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('Especifica como nos coñeciches');
    expect(mockFetch).not.toHaveBeenCalled();

    // Type custom value, then switch to predefined option and back to verify it hides
    await user.type(otherInput, 'Podcast cultural');
    await user.selectOptions(screen.getByLabelText(/^como nos coñeciches\?/i), 'press');
    expect(screen.queryByLabelText(/especifica como nos coñeciches/i)).not.toBeInTheDocument();

    // Switch back to other, fill custom value, and submit
    await user.selectOptions(screen.getByLabelText(/^como nos coñeciches\?/i), 'other');
    await user.type(screen.getByLabelText(/especifica como nos coñeciches/i), 'Podcast cultural');
    await user.click(screen.getByRole('button', { name: /enviar mensaxe/i }));

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    const formDataSent: FormData = mockFetch.mock.calls[0][1].body;
    expect(formDataSent.get('referralSource')).toBe('other');
    expect(formDataSent.get('referralSourceOther')).toBe('Podcast cultural');
  });
});
