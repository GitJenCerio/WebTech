'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';

export default function HomePricingPreview() {
  return (
    <section className="section-padding section-ash">
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
        className="max-w-3xl mx-auto px-2 sm:px-4 text-center"
      >
        <h2 className="text-3xl sm:text-4xl md:text-5xl font-heading text-center mb-4 px-3">
          Pricing
        </h2>
        <p className="text-[#71717a] mb-6 text-sm sm:text-base">
          Transparent pricing for all our services. Base Russian manicure from ₱1,500. Deposit ₱1,000 per service to secure your appointment.
        </p>
        <Link
          href="/pricing"
          className="brand-cta"
        >
          View full pricing
        </Link>
      </motion.div>
    </section>
  );
}
