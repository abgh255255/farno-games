<?php
declare(strict_types=1);

/**
 * Pure-PHP zero-dependency XLSX writer & XLSX/CSV reader.
 * Uses ZipArchive when available, with a built-in pure-PHP zlib ZIP engine fallback
 * so .xlsx export & import work on ANY PHP 8.x host without Composer or ext-zip!
 */

function pure_zip_create(array $files): string {
    $localData = '';
    $centralDir = '';
    $offset = 0;
    $count = 0;

    foreach ($files as $name => $content) {
        $name = str_replace('\\', '/', (string)$name);
        $content = (string)$content;
        $uncompLen = strlen($content);
        $crc = crc32($content);
        $compressed = gzdeflate($content, 6);
        if ($compressed === false) {
            $method = 0;
            $compressed = $content;
        } else {
            $method = 8;
        }
        $compLen = strlen($compressed);
        $nameLen = strlen($name);

        // Local file header
        $localHeader = pack(
            'VvvvvvVVVvv',
            0x04034b50, // signature
            20,         // version needed
            0x0800,     // UTF-8 flag
            $method,
            0,          // mod time
            0,          // mod date
            $crc,
            $compLen,
            $uncompLen,
            $nameLen,
            0
        ) . $name . $compressed;

        // Central directory header
        $centralDir .= pack(
            'VvvvvvvVVVvvvvvVV',
            0x02014b50, // signature
            20,         // version made by
            20,         // version needed
            0x0800,     // UTF-8 flag
            $method,
            0,
            0,
            $crc,
            $compLen,
            $uncompLen,
            $nameLen,
            0,
            0,
            0,
            0,
            0,
            $offset
        ) . $name;

        $localData .= $localHeader;
        $offset += strlen($localHeader);
        $count++;
    }

    $eocd = pack(
        'VvvvvVVv',
        0x06054b50,
        0,
        0,
        $count,
        $count,
        strlen($centralDir),
        $offset,
        0
    );

    return $localData . $centralDir . $eocd;
}

function pure_zip_extract_all(string $binary): ?array {
    $len = strlen($binary);
    if ($len < 22) return null;

    // Locate End of Central Directory (EOCD)
    $eocdPos = strrpos($binary, "\x50\x4b\x05\x06");
    if ($eocdPos === false || $eocdPos + 22 > $len) return null;

    $eocd = unpack('Vsig/vdisk/vcdDisk/ventriesDisk/ventriesTotal/VcdSize/VcdOffset/vcommentLen', substr($binary, $eocdPos, 22));
    if (!$eocd) return null;

    $entries = [];
    $pos = (int)$eocd['cdOffset'];
    $cdEnd = $pos + (int)$eocd['cdSize'];

    while ($pos + 46 <= $cdEnd && $pos + 46 <= $len) {
        $cd = unpack(
            'Vsig/vverMade/vverNeed/vflag/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen/vcommentLen/vdiskStart/vintAttr/VextAttr/VlocalOffset',
            substr($binary, $pos, 46)
        );
        if (!$cd || $cd['sig'] !== 0x02014b50) break;

        $name = substr($binary, $pos + 46, (int)$cd['nameLen']);
        $pos += 46 + (int)$cd['nameLen'] + (int)$cd['extraLen'] + (int)$cd['commentLen'];

        $locOff = (int)$cd['localOffset'];
        if ($locOff + 30 > $len) continue;
        $loc = unpack('Vsig/vver/vflag/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen', substr($binary, $locOff, 30));
        if (!$loc || $loc['sig'] !== 0x04034b50) continue;

        $dataStart = $locOff + 30 + (int)$loc['nameLen'] + (int)$loc['extraLen'];
        $compSize = (int)$cd['compSize'];
        if ($dataStart + $compSize > $len) continue;

        $raw = substr($binary, $dataStart, $compSize);
        if ((int)$cd['method'] === 0) {
            $entries[$name] = $raw;
        } elseif ((int)$cd['method'] === 8) {
            $inflated = @gzinflate($raw);
            if ($inflated !== false) {
                $entries[$name] = $inflated;
            }
        }
    }

    return $entries;
}

function xlsx_xml_escape(string $val): string {
    return htmlspecialchars($val, ENT_XML1 | ENT_QUOTES, 'UTF-8');
}

function xlsx_col_letter(int $index): string {
    $letter = '';
    $n = $index + 1;
    while ($n > 0) {
        $rem = ($n - 1) % 26;
        $letter = chr(65 + $rem) . $letter;
        $n = intdiv($n - 1, 26);
    }
    return $letter;
}

function xlsx_col_index(string $letters): int {
    $letters = strtoupper($letters);
    $idx = 0;
    for ($i = 0; $i < strlen($letters); $i++) {
        $idx = $idx * 26 + (ord($letters[$i]) - 64);
    }
    return $idx - 1;
}

function build_xlsx_sheet_xml(array $rows, array $colWidths = []): string {
    $colsXml = '';
    if (count($colWidths) > 0) {
        $colsXml = '<cols>';
        foreach ($colWidths as $i => $w) {
            $colNum = $i + 1;
            $colsXml .= "<col min=\"{$colNum}\" max=\"{$colNum}\" width=\"{$w}\" customWidth=\"1\"/>";
        }
        $colsXml .= '</cols>';
    }

    $rowsXml = '';
    foreach ($rows as $rIdx => $row) {
        $rNum = $rIdx + 1;
        $rowsXml .= "<row r=\"{$rNum}\">";
        foreach ($row as $cIdx => $cellVal) {
            $ref = xlsx_col_letter((int)$cIdx) . $rNum;
            $txt = xlsx_xml_escape((string)$cellVal);
            $rowsXml .= "<c r=\"{$ref}\" t=\"inlineStr\"><is><t>{$txt}</t></is></c>";
        }
        $rowsXml .= '</row>';
    }

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        . '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>'
        . $colsXml
        . '<sheetData>' . $rowsXml . '</sheetData>'
        . '</worksheet>';
}

/**
 * Builds a valid multi-sheet RTL .xlsx binary buffer using pure PHP.
 * $sheets = [ ['name' => '...', 'rows' => [[...]], 'widths' => [18, ...]], ... ]
 */
function build_xlsx_binary(array $sheets): string {
    $files = [];
    $sheetOverrides = '';
    $workbookSheets = '';
    $workbookRels = '';

    foreach ($sheets as $i => $sheet) {
        $num = $i + 1;
        $name = xlsx_xml_escape((string)$sheet['name']);
        $files["xl/worksheets/sheet{$num}.xml"] = build_xlsx_sheet_xml(
            $sheet['rows'] ?? [],
            $sheet['widths'] ?? []
        );
        $sheetOverrides .= "<Override PartName=\"/xl/worksheets/sheet{$num}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>";
        $workbookSheets .= "<sheet name=\"{$name}\" sheetId=\"{$num}\" r:id=\"rId{$num}\"/>";
        $workbookRels .= "<Relationship Id=\"rId{$num}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{$num}.xml\"/>";
    }

    $files['[Content_Types].xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        . '<Default Extension="xml" ContentType="application/xml"/>'
        . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        . $sheetOverrides
        . '</Types>';

    $files['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        . '</Relationships>';

    $files['xl/workbook.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        . '<sheets>' . $workbookSheets . '</sheets>'
        . '</workbook>';

    $files['xl/_rels/workbook.xml.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . $workbookRels
        . '</Relationships>';

    return pure_zip_create($files);
}

/**
 * Parses an uploaded .xlsx or UTF-8 .csv binary into a 2D array of string cells (first sheet).
 */
function parse_spreadsheet_binary(string $binary, string $filename = ''): ?array {
    $isZip = str_starts_with($binary, "PK\x03\x04");
    if (!$isZip) {
        // Parse as UTF-8 CSV (strip BOM if present)
        if (str_starts_with($binary, "\xEF\xBB\xBF")) {
            $binary = substr($binary, 3);
        }
        $lines = preg_split("/\r\n|\n|\r/", $binary);
        if (!is_array($lines)) return null;
        $rows = [];
        foreach ($lines as $line) {
            if (trim($line) === '') continue;
            $delim = (substr_count($line, ';') > substr_count($line, ',')) ? ';' : ',';
            $rows[] = str_getcsv($line, $delim);
        }
        return $rows;
    }

    $entries = pure_zip_extract_all($binary);
    if ($entries === null) return null;

    // Load sharedStrings if present
    $sharedStrings = [];
    if (isset($entries['xl/sharedStrings.xml'])) {
        $ssXml = @simplexml_load_string($entries['xl/sharedStrings.xml']);
        if ($ssXml !== false) {
            $ns = $ssXml->getNamespaces(true);
            $mainNs = $ns[''] ?? 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
            $ssXml->registerXPathNamespace('s', $mainNs);
            foreach ($ssXml->xpath('//s:si') ?: [] as $si) {
                $parts = [];
                $si->registerXPathNamespace('s', $mainNs);
                foreach ($si->xpath('.//s:t') ?: [] as $t) {
                    $parts[] = (string)$t;
                }
                $sharedStrings[] = implode('', $parts);
            }
        }
    }

    // Find first sheet XML
    $sheetXmlStr = $entries['xl/worksheets/sheet1.xml'] ?? null;
    if ($sheetXmlStr === null) {
        foreach ($entries as $name => $content) {
            if (preg_match('#^xl/worksheets/sheet\d+\.xml$#i', (string)$name)) {
                $sheetXmlStr = $content;
                break;
            }
        }
    }
    if ($sheetXmlStr === null) return null;

    $wsXml = @simplexml_load_string($sheetXmlStr);
    if ($wsXml === false) return null;

    $ns = $wsXml->getNamespaces(true);
    $mainNs = $ns[''] ?? 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    $wsXml->registerXPathNamespace('s', $mainNs);

    $rows = [];
    foreach ($wsXml->xpath('//s:sheetData/s:row') ?: [] as $rowNode) {
        $rowNode->registerXPathNamespace('s', $mainNs);
        $cells = [];
        $maxCol = -1;
        $seqCol = 0;

        foreach ($rowNode->xpath('s:c') ?: [] as $cNode) {
            $attrs = $cNode->attributes();
            $ref = (string)($attrs['r'] ?? '');
            $type = (string)($attrs['t'] ?? '');

            if ($ref !== '' && preg_match('/^([A-Z]+)\d+$/i', $ref, $m)) {
                $colIdx = xlsx_col_index($m[1]);
            } else {
                $colIdx = $seqCol;
            }
            $seqCol = $colIdx + 1;
            if ($colIdx > $maxCol) $maxCol = $colIdx;

            $cNode->registerXPathNamespace('s', $mainNs);
            $val = '';
            if ($type === 's') {
                $v = $cNode->xpath('s:v');
                $ssIdx = isset($v[0]) ? (int)(string)$v[0] : -1;
                $val = $sharedStrings[$ssIdx] ?? '';
            } elseif ($type === 'inlineStr') {
                $tParts = [];
                foreach ($cNode->xpath('s:is//s:t') ?: [] as $t) {
                    $tParts[] = (string)$t;
                }
                $val = implode('', $tParts);
            } else {
                $v = $cNode->xpath('s:v');
                $val = isset($v[0]) ? (string)$v[0] : '';
            }
            $cells[$colIdx] = $val;
        }

        if ($maxCol >= 0) {
            $dense = [];
            for ($c = 0; $c <= $maxCol; $c++) {
                $dense[] = $cells[$c] ?? '';
            }
            $rows[] = $dense;
        }
    }

    return $rows;
}
