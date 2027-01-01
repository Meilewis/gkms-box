import io,json,unittest
from unittest.mock import patch,MagicMock
from urllib.error import HTTPError
from gkms_local_exporter import request_short_code, short_code_endpoint, make_support_code, make_cidol_code
class ShortCodeTest(unittest.TestCase):
    def test_endpoint(self):
        self.assertEqual(short_code_endpoint(" https://box.example.com/api/binds/ "), "https://box.example.com/api/binds")
        self.assertEqual(short_code_endpoint("\ufeffhttps://box.example.com\u200b"), "https://box.example.com/api/binds")
        for url in ("http://box.example.com", "https://x@y.test", "https://x.test/wrong", "https://x.test?a=b"):
            with self.assertRaises(ValueError): short_code_endpoint(url)
    @patch("gkms_local_exporter.build_opener")
    def test_payload_and_result(self, opener):
        support,_=make_support_code([{"supportCardId":"s_card-3-0100","levelLimitRank":"SupportCardLevelLimitRank_2"}])
        cidol,_=make_cidol_code([{"idolCardId":"i_card-amao-3-002"}])
        response=opener.return_value.open.return_value.__enter__.return_value
        response.read.return_value=b'{"code":"g01234567"}'
        endpoint=short_code_endpoint("https://box.example.com")
        self.assertEqual(request_short_code(endpoint,support,cidol),"g01234567")
        req=opener.return_value.open.call_args.args[0]
        self.assertEqual(req.get_method(),"POST")
        self.assertEqual(req.full_url, endpoint)
        self.assertEqual(json.loads(req.data),{"box":support,"cidol":cidol})
        response.read.return_value=b'{"code":"g123"}'
        with self.assertRaisesRegex(ValueError,"有效"): request_short_code(endpoint,support,cidol)
        opener.return_value.open.side_effect=HTTPError(endpoint,429,"rate",{},io.BytesIO())
        with self.assertRaisesRegex(ValueError,"频繁"): request_short_code(endpoint,support,cidol)
if __name__=="__main__": unittest.main()

