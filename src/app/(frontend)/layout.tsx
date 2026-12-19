import React from 'react'
import './styles.css'

export const metadata = {
  description: 'Browse the product catalog and shopping sections.',
  title: 'Shop',
}

export default async function RootLayout(props: { children: React.ReactNode }) {
  const { children } = props

  return (
    <html lang="en">
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
