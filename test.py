# /// script
# dependencies = ["pymupdf"]
# ///
# AVERTISSEMENT SÉCURITÉ : prototype historique non durci.
# Ce script ajoute un filigrane vectoriel facilement supprimable avec un éditeur PDF
# et ne nettoie pas les métadonnées (EXIF/XMP/Info). Utilisez la PWA Filigrane Local
# avec l'option « Aplatir le PDF » pour protéger de vrais justificatifs.

import math
import os
import sys
import fitz  # Bibliothèque PyMuPDF

# Réglages visuels faciles à ajuster en haut du fichier
WATERMARK_TEXT = "COPIE EXCLUSIVE - NE PAS DIFFUSER"
TEXT_COLOR = (0.05, 0.18, 0.45)  # Bleu marine profond (composantes RGB de 0.0 à 1.0)
OPACITY = 0.25                   # 25 % d'opacité : visible sur fond gris, laisse le texte lisible
ANGLE = 30                       # Inclinaison des lignes en degrés

def add_tiled_watermark(input_pdf_path, output_pdf_path, watermark_text):
    doc = fitz.open(input_pdf_path)
    unit_text = f"{watermark_text}   •   "

    for page in doc:
        rect = page.rect
        diagonal = math.hypot(rect.width, rect.height)
        center = fitz.Point(rect.width / 2, rect.height / 2)

        # Taille de police proportionnelle au plus petit côté (adaptée A4 comme format carte)
        font_size = max(10, min(rect.width, rect.height) * 0.032)
        step_x = fitz.get_text_length(unit_text, fontname="helv", fontsize=font_size)
        step_y = font_size * 3.2  # Espacement vertical entre les lignes pour la lisibilité

        # Couvrir une zone élargie autour de la page pour remplir tous les coins après rotation
        y = -diagonal
        row_index = 0
        while y <= rect.height + diagonal:
            # Décalage d'une ligne sur deux (effet quinconce)
            x_offset = (row_index % 2) * (step_x / 2)
            x = -diagonal - x_offset

            while x <= rect.width + diagonal:
                page.insert_text(
                    fitz.Point(x, y),
                    unit_text,
                    fontsize=font_size,
                    fontname="helv",
                    color=TEXT_COLOR,
                    fill_opacity=OPACITY,
                    morph=(center, fitz.Matrix(ANGLE)),
                )
                x += step_x

            y += step_y
            row_index += 1

    doc.save(output_pdf_path)
    doc.close()
    print(f"Fichier créé : {output_pdf_path}")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print('Usage : uv run test.py "permis (1).pdf"')
        sys.exit(1)

    input_path = sys.argv[1]
    base, ext = os.path.splitext(input_path)
    output_path = f"{base}_filigrane{ext}"

    add_tiled_watermark(input_path, output_path, WATERMARK_TEXT)