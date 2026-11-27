import io

from rest_framework.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase
from PIL import Image

from .validators import validate_image_upload


def _image_bytes(fmt):
    buf = io.BytesIO()
    Image.new('RGB', (4, 4), (200, 30, 30)).save(buf, format=fmt)
    return buf.getvalue()


class ImageUploadFormatsTests(SimpleTestCase):
    """validate_image_upload only lets accepted formats reach a Pillow decoder."""

    def test_accepted_formats_pass(self):
        for fmt, mime in (('PNG', 'image/png'), ('JPEG', 'image/jpeg'), ('WEBP', 'image/webp'), ('GIF', 'image/gif')):
            with self.subTest(fmt=fmt):
                f = SimpleUploadedFile(f'a.{fmt.lower()}', _image_bytes(fmt))
                self.assertEqual(validate_image_upload(f), mime)
                self.assertEqual(f.tell(), 0, 'the file position is restored for the next reader')

    def test_other_formats_are_refused_before_decoding(self):
        for fmt in ('TIFF', 'BMP', 'PPM'):
            with self.subTest(fmt=fmt):
                with self.assertRaises(ValidationError):
                    validate_image_upload(SimpleUploadedFile('a.png', _image_bytes(fmt)))

    def test_non_image_is_refused(self):
        with self.assertRaises(ValidationError):
            validate_image_upload(SimpleUploadedFile('a.png', b'not an image at all'))
