import React, { useState, useRef } from 'react';
import { Sparkles, Loader2, Send, Paperclip, X } from 'lucide-react';

// Variabel API Key di Canvas Environment biasanya disediakan sebagai string kosong
// Kami akan mengandalkan runtime Canvas untuk menyediakan kunci yang diperlukan.
const apiKey = "" 
// Menggunakan model yang mendukung multimodal (seperti gemini-2.5-flash-preview-09-2025)
const API_URL = 
`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

// Helper untuk penundaan sederhana (untuk backoff eksponensial)
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const App = () => {
  const fileInputRef = useRef(null);
  const [prompt, setPrompt] = useState('');
  const [response, setResponse] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  // State baru untuk lampiran
  const [file, setFile] = useState(null); // Objek File
  // Diubah namanya dari imageBase64 menjadi fileBase64
  const [fileBase64, setFileBase64] = useState(''); // Data Base64 tanpa prefix Data URL

  // State untuk Boolean Search
  const [must, setMust] = useState('');
  const [mustNot, setMustNot] = useState('');
  const [should, setShould] = useState('');

  /**
   * Menangani pemilihan file, mengonversinya ke Base64.
   * Mendukung Image dan PDF.
   */
  const handleFileChange = (e) => {
    const selectedFile = e.target.files[0];
    if (selectedFile) {
      const isImage = selectedFile.type.startsWith('image/');
      const isPdf = selectedFile.type === 'application/pdf';

      // Validasi untuk hanya menerima Gambar atau PDF
      if (!isImage && !isPdf) {
        setError("Hanya file gambar (PNG, JPEG, dll.) atau dokumen PDF (.pdf) yang didukung.");
        setFile(null);
        setFileBase64('');
        return;
      }

      setError(null);
      setFile(selectedFile);

      const reader = new FileReader();
      reader.onloadend = () => {
        // Hapus prefix Data URL (misalnya, "data:application/pdf;base64,")
        const base64String = reader.result.split(',')[1];
        setFileBase64(base64String); // Gunakan state yang diubah namanya
      };
      reader.readAsDataURL(selectedFile);
    } else {
      setFile(null);
      setFileBase64('');
    }
  };

  /**
   * Membersihkan lampiran file.
   */
  const clearAttachment = () => {
    setFile(null);
    setFileBase64('');
    if (fileInputRef.current) {
      fileInputRef.current.value = null; // Clear input file
    }
  };


  /**
   * Mengambil konten dari Gemini API dengan Exponential Backoff.
   */
  const generateContent = async () => {
    // Diperbarui untuk memeriksa fileBase64
    if (!prompt.trim() && !fileBase64) {
      setError("Prompt atau lampiran file tidak boleh kosong.");
      return;
    }

    setLoading(true);
    setError(null);
    setResponse('');
    
    // System instruction untuk mengarahkan persona model dengan boolean search
    let systemPrompt = "Anda adalah asisten AI yang ramah, ringkas, dan sangat membantu. Balas dalam Bahasa Indonesia.";
    
    // Tambahkan instruksi boolean search jika ada kriteria
    if (must.trim() || mustNot.trim() || should.trim()) {
      systemPrompt += "\n\nKriteria Pencarian Boolean:";
      if (must.trim()) {
        systemPrompt += `\n- HARUS mengandung kata-kata: ${must}`;
      }
      if (mustNot.trim()) {
        systemPrompt += `\n- TIDAK BOLEH mengandung kata-kata: ${mustNot}`;
      }
      if (should.trim()) {
        systemPrompt += `\n- SEBAIKNYA mengandung (booster): ${should}`;
      }
      systemPrompt += "\n\nPastikan respons Anda mempertimbangkan kriteria boolean ini saat memberikan jawaban.";
    }

    // 1. Susun array 'parts' untuk payload multimodal
    const contentsParts = [];

    // Tambahkan file jika ada (gambar atau PDF)
    if (fileBase64 && file) {
      contentsParts.push({
        inlineData: {
          mimeType: file.type, // Gunakan mime type yang terdeteksi
          data: fileBase64, // Gunakan state yang diubah namanya
        }
      });
    }

    // Tambahkan prompt teks
    if (prompt.trim()) {
      contentsParts.push({ text: prompt });
    }

    const payload = {
      contents: [{ parts: contentsParts }],
      // Opsional: Aktifkan Google Search grounding untuk jawaban berbasis web terbaru
      tools: [{ "google_search": {} }], 
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
    };

    let result = null;
    let attempt = 0;
    const maxAttempts = 3;

    while (attempt < maxAttempts) {
      attempt++;
      try {
        const fetchOptions = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        };

        const apiResponse = await fetch(API_URL, fetchOptions);

        if (!apiResponse.ok) {
          // Jika respons tidak OK (misalnya 429 Too Many Requests), coba lagi
          if (apiResponse.status === 429 && attempt < maxAttempts) {
            const delay = 2 ** attempt * 1000 + Math.random() * 1000;
            console.warn(`Percobaan ke-${attempt} gagal (Status: ${apiResponse.status}). Mencoba lagi dalam ${delay / 1000} detik...`);
            await sleep(delay);
            continue; // Lanjut ke iterasi while berikutnya
          }
          throw new Error(`Permintaan API gagal dengan status: ${apiResponse.status}`);
        }

        result = await apiResponse.json();
        break; // Keluar dari loop jika berhasil
      } catch (e) {
        console.error("Kesalahan saat melakukan fetch:", e);
        setError(`Gagal berkomunikasi dengan API: ${e.message}. Coba lagi nanti.`);
        break; // Keluar dari loop jika terjadi kesalahan non-retriable
      }
    }

    setLoading(false);
    // clearAttachment(); // Opsional: bersihkan lampiran setelah penggunaan

    if (result && result.candidates && result.candidates.length > 0) {
      try {
        const generatedText = result.candidates[0].content?.parts.map(p => p.text).join('\n') || 'Gagal mendapatkan teks yang valid.';
        setResponse(generatedText);
      } catch (e) {
        setResponse('Format respons tidak terduga. Lihat konsol untuk detail.');
        console.error("Kesalahan parsing respons:", e, result);
      }
    } else if (!error) {
      // Hanya set error jika belum ada error dari blok try/catch
      setError('Gagal menghasilkan konten. Respons API kosong atau tidak valid.');
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-8 flex justify-center items-start pt-10 font-[Inter]">
      <div className="w-full max-w-3xl bg-white shadow-xl rounded-2xl p-6 sm:p-8 border border-gray-100">
        
        {/* Header */}
        <div className="flex items-center space-x-3 mb-6 border-b pb-4">
          <Sparkles className="text-indigo-600 w-6 h-6" />
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">Generator Konten Multimodal Gemini</h1>
        </div>

        {/* Input Area */}
        <div className="mb-6">
          <label htmlFor="prompt-input" className="block text-sm font-medium text-gray-700 mb-2">
            Permintaan Anda (dan/atau lampiran file):
          </label>
          <textarea
            id="prompt-input"
            rows="3"
            className="w-full p-4 border border-gray-300 rounded-xl focus:ring-indigo-500 focus:border-indigo-500 transition duration-150 ease-in-out resize-none text-gray-800 shadow-sm"
            placeholder="Masukkan permintaan Anda di sini... (e.g., 'Analisis isi dokumen PDF ini')"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={loading}
          />

          {/* Attachment / Lampiran UI */}
          <div className="mt-3 flex items-center justify-between">
            {/* Hidden File Input - Diperbarui accept */}
            <input
              type="file"
              accept="image/*, application/pdf"
              onChange={handleFileChange}
              ref={fileInputRef}
              className="hidden"
              disabled={loading}
            />

            {/* Attachment Button - Diperbarui label */}
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className="flex items-center space-x-2 px-4 py-2 text-sm font-medium rounded-full text-indigo-700 bg-indigo-100 hover:bg-indigo-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Paperclip className="w-4 h-4" />
              {file ? 'Ganti File' : 'Lampirkan File (Gambar/PDF)'}
            </button>

            {/* Attachment Info (if file is present) */}
            {file && (
              <div className="flex items-center space-x-2 p-2 bg-white border border-indigo-200 rounded-xl shadow-sm text-sm text-gray-700">
                <span className="truncate max-w-xs">{file.name}</span>
                <button
                  onClick={clearAttachment}
                  disabled={loading}
                  className="text-gray-400 hover:text-gray-600 p-1 rounded-full hover:bg-gray-100 disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Boolean Search Filters */}
        <div className="mb-6 p-4 bg-gray-50 rounded-xl border border-gray-200">
          <h3 className="text-sm font-semibold text-gray-700 mb-3">Filter Pencarian Boolean (Opsional)</h3>
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label htmlFor="must" className="block text-xs font-medium text-gray-600 mb-1">
                HARUS mengandung:
              </label>
              <input
                type="text"
                id="must"
                value={must}
                onChange={(e) => setMust(e.target.value)}
                placeholder="Pisahkan dengan koma"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-emerald-500 focus:border-emerald-500 bg-emerald-50"
                disabled={loading}
              />
            </div>
            <div>
              <label htmlFor="must-not" className="block text-xs font-medium text-gray-600 mb-1">
                TIDAK BOLEH mengandung:
              </label>
              <input
                type="text"
                id="must-not"
                value={mustNot}
                onChange={(e) => setMustNot(e.target.value)}
                placeholder="Pisahkan dengan koma"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-red-500 focus:border-red-500 bg-red-50"
                disabled={loading}
              />
            </div>
            <div>
              <label htmlFor="should" className="block text-xs font-medium text-gray-600 mb-1">
                SEBAIKNYA mengandung (booster):
              </label>
              <input
                type="text"
                id="should"
                value={should}
                onChange={(e) => setShould(e.target.value)}
                placeholder="Pisahkan dengan koma"
                className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-amber-500 focus:border-amber-500 bg-amber-50"
                disabled={loading}
              />
            </div>
          </div>
        </div>

        {/* Button & Loading */}
        <button
          onClick={generateContent}
          disabled={loading || (!prompt.trim() && !file)}
          className="w-full flex justify-center items-center px-6 py-3 border border-transparent text-base font-medium rounded-xl shadow-lg text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition duration-300 ease-in-out disabled:opacity-50 disabled:cursor-not-allowed transform hover:scale-[1.01]"
        >
          {loading ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Sedang Menghasilkan...
            </>
          ) : (
            <>
              <Send className="mr-2 h-5 w-5" />
              Hasilkan Konten
            </>
          )}
        </button>

        {/* Error Message */}
        {error && (
          <div className="mt-6 p-4 bg-red-100 border border-red-400 text-red-700 rounded-xl">
            <p className="font-semibold">Kesalahan:</p>
            <p className="text-sm">{error}</p>
          </div>
        )}

        {/* Output Area */}
        <div className="mt-8 pt-6 border-t border-gray-200">
          <h2 className="text-xl font-semibold text-gray-800 mb-3 flex items-center">
            <Sparkles className="w-5 h-5 mr-2 text-yellow-500" />
            Hasil Generasi
          </h2>
          <div className="bg-gray-100 p-4 sm:p-5 rounded-xl min-h-[150px] shadow-inner whitespace-pre-wrap">
            {response ? (
              <p className="text-gray-700 leading-relaxed">{response}</p>
            ) : loading ? (
              <div className="text-center text-gray-500 pt-10">
                <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
                <p>Menunggu respons dari model...</p>
              </div>
            ) : (
              <p className="text-gray-500 italic">
                Ketik permintaan di atas, lampirkan file (gambar atau PDF), atau keduanya, lalu klik 'Hasilkan Konten' untuk mencoba model Gemini.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default App;
