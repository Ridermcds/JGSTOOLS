using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;

namespace LuaToolsGui.Services;

/// <summary>
/// Shared AES-256-GCM + Brotli (Optimal) packer/unpacker for embedded encrypted game/DLC catalogs.
/// Binary wire format:
///   [0..4)   Magic "PBEC" (4 bytes)
///   [4..5)   Version 0x01 (1 byte)
///   [5..17)  Random 12-byte AES-GCM nonce
///   [17..33) 16-byte AES-GCM authentication tag
///   [33..N)  AES-256-GCM ciphertext of Brotli-compressed UTF-8 JSON bytes (5-byte header used as AAD)
/// </summary>
public static class CatalogCrypto
{
    private static readonly byte[] MagicHeader = [(byte)'P', (byte)'B', (byte)'E', (byte)'C', 0x01];
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private const int HeaderOverhead = 5 + NonceSize + TagSize;

    // Deterministic 256-bit AES key derived via SHA-256 over application-specific material.
    private static readonly byte[] AesKey = SHA256.HashData(
        Encoding.UTF8.GetBytes("ProjectBUnlocker::JGS::Catalog::AES256GCM::v1::9F4C2A7E1B8D6035"));

    /// <summary>Compress UTF-8 payload with Brotli (Optimal) and encrypt using AES-256-GCM.</summary>
    public static byte[] CompressAndEncrypt(ReadOnlySpan<byte> plaintextUtf8)
    {
        byte[] compressed;
        using (var ms = new MemoryStream())
        {
            using (var brotli = new BrotliStream(ms, CompressionLevel.Optimal, leaveOpen: true))
                brotli.Write(plaintextUtf8);
            compressed = ms.ToArray();
        }

        byte[] output = new byte[HeaderOverhead + compressed.Length];
        MagicHeader.CopyTo(output, 0);

        Span<byte> nonce = output.AsSpan(5, NonceSize);
        Span<byte> tag = output.AsSpan(5 + NonceSize, TagSize);
        Span<byte> ciphertext = output.AsSpan(HeaderOverhead);

        RandomNumberGenerator.Fill(nonce);

        using var aes = new AesGcm(AesKey, TagSize);
        aes.Encrypt(nonce, compressed, ciphertext, tag, associatedData: MagicHeader);
        return output;
    }

    /// <summary>Verify AES-256-GCM authentication tag, decrypt, and Brotli-decompress purely in memory.</summary>
    public static byte[] DecryptAndDecompress(ReadOnlySpan<byte> encryptedPayload)
    {
        if (encryptedPayload.Length < HeaderOverhead)
            throw new InvalidDataException("Encrypted catalog payload is truncated.");

        if (!encryptedPayload[..5].SequenceEqual(MagicHeader))
            throw new InvalidDataException("Invalid encrypted catalog header or unsupported version.");

        ReadOnlySpan<byte> nonce = encryptedPayload.Slice(5, NonceSize);
        ReadOnlySpan<byte> tag = encryptedPayload.Slice(5 + NonceSize, TagSize);
        ReadOnlySpan<byte> ciphertext = encryptedPayload.Slice(HeaderOverhead);

        byte[] compressed = new byte[ciphertext.Length];
        using (var aes = new AesGcm(AesKey, TagSize))
            aes.Decrypt(nonce, ciphertext, tag, compressed, associatedData: MagicHeader);

        using var input = new MemoryStream(compressed, writable: false);
        using var brotli = new BrotliStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        brotli.CopyTo(output);
        return output.ToArray();
    }
}
