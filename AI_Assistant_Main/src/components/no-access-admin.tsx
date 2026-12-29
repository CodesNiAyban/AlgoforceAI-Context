import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Button } from "./ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "./ui/card";

const NoAccessAdmin = () => {
    return (
        <div className="flex items-center justify-center h-screen p-10">
            <Card className="w-full sm:w-96">
                <CardHeader>
                    <CardTitle className="flex items-center justify-center">
                        <TriangleAlert className="h-6 w-6 mr-1 text-primary" />
                        Access Denied
                    </CardTitle>
                    <CardDescription className="flex items-center justify-center">
                        You must be an admin to access this page
                    </CardDescription>
                    <Button asChild variant="outline">
                        <Link href="/">Return Home</Link>
                    </Button>
                </CardHeader>
            </Card>
        </div>
    );
}

export default NoAccessAdmin;