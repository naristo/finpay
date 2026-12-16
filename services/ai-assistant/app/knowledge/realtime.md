# Real-time Online rail

Real-time Online is the fallback interbank switch. The same pacs.008 family is used, with local instrument RTOL instead of INST.

Fee is Rp 6.500. The per-payment limit is Rp 1.000.000.000. Minimum is Rp 10.000. Currency is IDR.

Use Real-time Online when BI-Fast times out or the destination bank is in maintenance. The assistant should offer to prefill the same beneficiary, amount, and note on the REALTIME channel. Nothing is sent until the customer confirms.
