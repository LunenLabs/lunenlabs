import Header from "../components/Header";
import Hero from "../components/Hero";
import AboutLunenLabs from "../components/AboutLunenLabs";
import ProductLineup from "../components/ProductLineup";
import BlogLinks from "../components/BlogLinks";
import FAQ from "../components/FAQ";
import Footer from "../components/Footer";

export default function Landing() {
  return (
    <>
      <Header />
      <main>
        <Hero />
        <ProductLineup />
        <AboutLunenLabs />
        <BlogLinks />
        <FAQ />
      </main>
      <Footer />
    </>
  );
}
