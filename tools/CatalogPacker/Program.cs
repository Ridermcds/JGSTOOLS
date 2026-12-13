using System.Text;
using System.Text.Json;
using LuaToolsGui.Services;

const string DefaultGamesJson = """
[
  {
    "appid": 10,
    "name": "Counter-Strike",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  },
  {
    "appid": 20,
    "name": "Team Fortress Classic",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  },
  {
    "appid": 620,
    "name": "Portal 2",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  },
  {
    "appid": 1250,
    "name": "Killing Floor",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  }
]
""";

const string DefaultDlcJson = """
[
  {
    "appid": 660,
    "name": "Portal 2 Sixense MotionPack DLC",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  },
  {
    "appid": 1256,
    "name": "Killing Floor Outbreak Character Pack",
    "last_modified": 1745368572,
    "price_change_number": 39636801
  }
]
""";

if (args.Length < 2)
{
    Console.Error.WriteLine("Usage: CatalogPacker <inputJsonPath> <outputEncPath> [--default-type games|dlc]");
    return 1;
}

string inputPath = Path.GetFullPath(args[0]);
string outputPath = Path.GetFullPath(args[1]);
string? defaultType = null;

for (int i = 2; i < args.Length - 1; i++)
{
    if (args[i].Equals("--default-type", StringComparison.OrdinalIgnoreCase))
        defaultType = args[i + 1];
}

// Ensure default sample JSON exists on a fresh clone where gitignored Data/*.json hasn't been supplied yet.
if (!File.Exists(inputPath))
{
    string? inputDir = Path.GetDirectoryName(inputPath);
    if (!string.IsNullOrEmpty(inputDir))
        Directory.CreateDirectory(inputDir);

    string sample = string.Equals(defaultType, "dlc", StringComparison.OrdinalIgnoreCase)
        ? DefaultDlcJson
        : DefaultGamesJson;

    File.WriteAllText(inputPath, sample + Environment.NewLine, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
    Console.WriteLine($"[CatalogPacker] Created default sample catalog at {inputPath}");
}

byte[] rawJson = File.ReadAllBytes(inputPath);
// Strip optional UTF-8 BOM (0xEF 0xBB 0xBF) so JSON files saved from Windows tools parse cleanly.
if (rawJson.Length >= 3 && rawJson[0] == 0xEF && rawJson[1] == 0xBB && rawJson[2] == 0xBF)
    rawJson = rawJson[3..];

// Validate JSON array structure before packing so malformed catalog files fail fast at build time.
using (var doc = JsonDocument.Parse(rawJson))
{
    if (doc.RootElement.ValueKind != JsonValueKind.Array)
    {
        Console.Error.WriteLine($"[CatalogPacker] Expected top-level JSON array in {inputPath}");
        return 2;
    }
}

byte[] encrypted = CatalogCrypto.CompressAndEncrypt(rawJson);

string? outDir = Path.GetDirectoryName(outputPath);
if (!string.IsNullOrEmpty(outDir))
    Directory.CreateDirectory(outDir);

string tmpPath = outputPath + ".tmp";
File.WriteAllBytes(tmpPath, encrypted);
File.Move(tmpPath, outputPath, overwrite: true);

double ratio = rawJson.Length > 0 ? (double)encrypted.Length / rawJson.Length * 100.0 : 0;
Console.WriteLine($"[CatalogPacker] Packed {Path.GetFileName(inputPath)} ({rawJson.Length:N0} B) -> {Path.GetFileName(outputPath)} ({encrypted.Length:N0} B, {ratio:0.0}%)");
return 0;
